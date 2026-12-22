/**
 * Runs one-pagers in the background, in one of two ways:
 *
 * - Claude Code (CLAUDE_TASK_FIRE_URL set): the app fires a Claude Code scheduled task, which
 *   writes and reviews the page in the cloud on the owner's Claude plan, with no API key. See
 *   scripts/agent.ts and agent/INSTRUCTIONS.md.
 * - Claude API (otherwise): one model call per request, as below.
 *
 * In API mode:
 *
 *   POST /api/runs        saves the run, then calls the step route
 *   POST /api/runs/step   answers at once, then (after the response) does one step, saves it and
 *                         calls itself for the next one, until the run is done
 *
 * No request does more than one model call, so none comes near the hosting time limit. Progress
 * is saved after every step: if one fails or dies, "Try again" carries on from there.
 */
import { getLLM } from "@/lib/ai/client";
import { ModelStopError } from "@/lib/ai/providers/anthropic";
import { advance, startState, type RunState } from "@/lib/onepager/pipeline";
import { renderPdf } from "@/lib/onepager/render";
import { claimRun, failRun, saveStep, type RunRow } from "@/lib/db";
import { BotError, sendDocument, sendMessage, type Keyboard } from "@/lib/telegram/bot";

/** A step gives up after this long, so it can still report the failure before the host stops it. */
export const STEP_TIMEOUT_MS = 270_000;
/** Must outlast STEP_TIMEOUT_MS plus saving, and stay under the step route's maxDuration (300 s)... */
const LOCK_SECONDS = 330; // ...or close to it: a stalled run becomes retryable once this passes.

export function appUrl(): string {
  const u = process.env.APP_URL;
  if (!u) throw new Error("APP_URL is not set");
  return u.replace(/\/+$/, "");
}

function stepSecret(): string {
  const s = process.env.STEP_SECRET;
  if (!s) throw new Error("STEP_SECRET is not set");
  return s;
}

export function isStepRequest(req: Request): boolean {
  const s = process.env.STEP_SECRET;
  return !!s && req.headers.get("x-step-secret") === s;
}

/** Asks the step route to do the run's next step. Resolves once the route has accepted it. */
export async function triggerStep(runId: string): Promise<void> {
  const res = await fetch(`${appUrl()}/api/runs/step`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-step-secret": stepSecret() },
    body: JSON.stringify({ runId }),
  });
  if (res.status !== 202) throw new Error(`Step route answered ${res.status}`);
}

/**
 * Starts a Claude Code session from the scheduled task's API trigger.
 * https://platform.claude.com/docs/en/api/claude-code/routines-fire (experimental: may change)
 * Returns "later" when the hourly fire limit is used up: the task's own hourly run picks it up.
 */
export async function fireTask(): Promise<"started" | "later"> {
  const url = process.env.CLAUDE_TASK_FIRE_URL;
  const token = process.env.CLAUDE_TASK_TOKEN;
  if (!url || !token) throw new Error("CLAUDE_TASK_FIRE_URL and CLAUDE_TASK_TOKEN must both be set");
  const res = await fetch(url, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: "{}",
  });
  if (res.ok) return "started";
  if (res.status === 429) return "later";
  const body = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
  throw new Error(`Claude Code task didn't start (${res.status}${body.error?.message ? `: ${body.error.message}` : ""})`);
}

export const usesClaudeCode = () => !!process.env.CLAUDE_TASK_FIRE_URL;

/** Gets a waiting run worked on, whichever way this deployment runs them. */
export async function startWork(runId: string): Promise<"started" | "later"> {
  if (usesClaudeCode()) return fireTask();
  await triggerStep(runId);
  return "started";
}

export function retryKeyboard(runId: string): Keyboard {
  return { inline_keyboard: [[{ text: "Try again", callback_data: `retry:${runId}` }]] };
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("This step took too long")), ms);
  });
  return Promise.race([p, timeout]).finally(() => clearTimeout(timer));
}

/** What to tell the user when a step fails: enough to act on, nothing secret. */
export function describeError(e: unknown): string {
  if (e instanceof ModelStopError) return e.message;
  const err = e as { name?: string; status?: number; message?: string };
  if (typeof err?.status === "number") {
    if (err.status === 401 || err.status === 403) return "Claude rejected the API key; check ANTHROPIC_API_KEY";
    if (err.status === 429) return "Claude is rate limiting this account; try again in a minute";
    if (err.status >= 500) return "Claude is having trouble right now; try again shortly";
    return `Claude API error ${err.status}`;
  }
  return err?.message?.slice(0, 200) || "Unknown error";
}

function slug(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);
}

export function pdfFilename(run: RunRow): string {
  return `pagesmith-${slug(run.intake.buyerCompany)}-${slug(run.intake.buyerRole)}.pdf`;
}

/**
 * The finished one-pager, sent to the user's chat. If Telegram won't let the bot message them
 * (they signed in on the website and never started the bot), the PDF still waits on the website.
 */
export async function deliver(run: RunRow, state: RunState): Promise<void> {
  const r = state.result!;
  const { pdf } = await renderPdf(r.draft, { title: `${run.offer.product} for ${run.intake.buyerCompany}`, author: run.offer.seller });
  const who = `${run.intake.buyerRole} at ${run.intake.buyerCompany}`;
  const caption = r.status === "ship"
    ? `Your one-pager for the ${who} is ready. It scored ${r.review.total}/100.`
    : `Here's the best draft for the ${who}. It scored ${r.review.total}/100, under the 80 needed to ship, after ${r.steps.length} drafts. Worth a read before you send it.`;
  try {
    await sendDocument(run.telegram_id, pdf, pdfFilename(run), caption);
  } catch (e) {
    if (!(e instanceof BotError)) throw e;
    console.error(`run ${run.id}: PDF not sent to Telegram (${e.message}); it's on the website`);
  }
}

/** Does one step of a run. Called after the step route has answered, so it can take minutes. */
export async function runOneStep(runId: string): Promise<void> {
  const run = await claimRun(runId, LOCK_SECONDS);
  if (!run) return; // finished, or another request is on it

  try {
    let state = run.state ?? startState();
    if (state.next !== "done") {
      const llm = getLLM();
      if (!llm) throw new Error("No model is set up (AI_PROVIDER is empty)");
      state = await withTimeout(advance(state, { offer: run.offer, intake: run.intake, library: run.library, llm }), STEP_TIMEOUT_MS);
    }

    if (state.next === "done") {
      // Save first, so a failed send can be retried without paying for the run again.
      await saveStep(runId, state, "running");
      await deliver(run, state);
      await saveStep(runId, state, "done");
      return;
    }

    await saveStep(runId, state, "running");
    await triggerStep(runId);
  } catch (e) {
    const why = describeError(e);
    console.error(`run ${runId} failed:`, why); // no buyer details in logs
    await failRun(runId, why);
    await sendMessage(run.telegram_id, `Your one-pager for the ${run.intake.buyerRole} at ${run.intake.buyerCompany} stopped: ${why}. Your progress is saved.`, retryKeyboard(runId))
      .catch(() => {});
  }
}
