/**
 * Pagesmith's worker for a Claude Code session: picks up waiting one-pagers from the database and
 * runs the usual pipeline on them, with the session answering the model's part through files.
 * Follow agent/INSTRUCTIONS.md; in short:
 *
 *   npx tsx scripts/agent.ts next            do everything that needs no model; print what's needed
 *   npx tsx scripts/agent.ts fail "<why>"    give up on the current run and tell its owner
 *
 * Needs DATABASE_URL and TELEGRAM_BOT_TOKEN. Progress is saved to the database after every step, so
 * if the session ends mid-run, the next one carries on from there.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { clearHandoff, handoffLLM, NeedAnswer } from "../lib/ai/providers/handoff";
import { claimNextRun, extendLock, failRun, getRun, saveStep, type RunRow } from "../lib/db";
import { advance, startState, stepLabel } from "../lib/onepager/pipeline";
import { deliver, retryKeyboard } from "../lib/runs";
import { sendMessage } from "../lib/telegram/bot";

try { process.loadEnvFile(".env.local"); } catch { /* use the environment as it is */ }

const WORK = "work";
const CURRENT = join(WORK, "current.json");
/** How long a session holds a run between commands before another may take it over. */
const LOCK_SECONDS = 30 * 60;
/** A run picked up this many times without finishing is given up on. */
const MAX_CLAIMS = 3;

const readCurrent = (): string | null => (existsSync(CURRENT) ? (JSON.parse(readFileSync(CURRENT, "utf8")).runId as string) : null);
function setCurrent(runId: string | null) {
  mkdirSync(WORK, { recursive: true });
  if (runId) writeFileSync(CURRENT, JSON.stringify({ runId }));
  else rmSync(CURRENT, { force: true });
  clearHandoff(WORK);
}

const who = (r: RunRow) => `${r.intake.buyerRole} at ${r.intake.buyerCompany}`;

async function giveUp(run: RunRow, why: string) {
  await failRun(run.id, why);
  await sendMessage(run.telegram_id, `Your one-pager for the ${who(run)} stopped: ${why}. Your progress is saved.`, retryKeyboard(run.id)).catch(() => {});
  setCurrent(null);
  console.log(`GAVE UP on the run for the ${who(run)}: ${why}`);
}

/** The run this session is on, or the next waiting one. */
async function currentOrNext(): Promise<RunRow | null> {
  const id = readCurrent();
  const run = id ? await getRun(id) : null;
  if (run?.status === "running") {
    await extendLock(run.id, LOCK_SECONDS);
    return run;
  }
  setCurrent(null);
  for (;;) {
    const next = await claimNextRun(LOCK_SECONDS);
    if (!next) return null;
    if (next.claims > MAX_CLAIMS) {
      await giveUp(next, `it was started ${MAX_CLAIMS} times without finishing`);
      continue;
    }
    setCurrent(next.id);
    console.log(`PICKED UP a one-pager for the ${who(next)}${next.state ? `, carrying on from: ${stepLabel(next.state)}` : ""}.`);
    return next;
  }
}

function explain(e: NeedAnswer) {
  console.log("");
  if (e.problem) {
    console.log(`FIX THE ANSWER. ${e.message}`);
    console.log(`Correct ${e.answerPath} so it matches the schema in ${e.requestPath}, then run \`npx tsx scripts/agent.ts next\` again.`);
    return;
  }
  const label = { generate: "WRITE A DRAFT", revise: "REVISE THE DRAFT", skim: "RUN THE BLIND SKIM", judge: "RUN THE JUDGE", other: "ANSWER" }[e.kind];
  console.log(`NEEDED: ${label}.`);
  if (e.kind === "skim" || e.kind === "judge") {
    console.log(`Start a NEW subagent with a fresh context (not a fork, and not yourself). Give it the full text of ${e.requestPath} and nothing else, and tell it to reply with the JSON object only.`);
    console.log(`Save its reply, unchanged, to ${e.answerPath}.`);
  } else {
    console.log(`Read ${e.requestPath} and follow it. Write the JSON object it asks for to ${e.answerPath}.`);
  }
  console.log("Then run `npx tsx scripts/agent.ts next` again.");
}

async function next() {
  for (;;) {
    const run = await currentOrNext();
    if (!run) {
      console.log("QUEUE EMPTY. Nothing is waiting; you're done.");
      return;
    }
    const state = run.state ?? startState();

    if (state.next === "done") {
      await saveStep(run.id, state, "running");
      await deliver(run, state);
      await saveStep(run.id, state, "done");
      setCurrent(null);
      console.log(`DELIVERED the one-pager for the ${who(run)} (${state.result!.status}, ${state.result!.review.total}/100). Checking for more…`);
      continue;
    }

    let after;
    try {
      after = await advance(state, { offer: run.offer, intake: run.intake, library: run.library, llm: handoffLLM(WORK) });
    } catch (e) {
      if (e instanceof NeedAnswer) return explain(e);
      throw e;
    }
    await saveStep(run.id, after, "running");
    clearHandoff(WORK);

    const reviewed = after.steps.length > state.steps.length ? after.steps[after.steps.length - 1] : null;
    if (reviewed) {
      const failed = reviewed.review.gates.filter((g) => !g.pass).map((g) => g.id);
      console.log(`Reviewed a ${reviewed.kind === "generate" ? "new draft" : "revision"}: ${reviewed.review.total}/100, ${reviewed.review.decision}${failed.length ? ` (failed ${failed.join(", ")})` : ""}.`);
    }
    console.log(`Next: ${stepLabel(after)}.`);
  }
}

async function fail(why: string) {
  const id = readCurrent();
  const run = id ? await getRun(id) : null;
  if (!run || run.status !== "running") {
    console.log("No run in progress in this session.");
    return;
  }
  await giveUp(run, why || "the worker couldn't finish it");
}

const [cmd, ...args] = process.argv.slice(2);
try {
  if (cmd === "next") await next();
  else if (cmd === "fail") await fail(args.join(" ").slice(0, 300));
  else {
    console.log('Usage: npx tsx scripts/agent.ts next | fail "<why>"');
    process.exitCode = 1;
  }
} catch (e) {
  console.error(`ERROR: ${(e as Error).message}`);
  process.exitCode = 1;
}
