/**
 * Makes a one-pager: generate, review, revise the weak criteria (up to the rubric's limit), and
 * start over with the failure reasons if it still doesn't pass. Returns the first draft that
 * ships, or the best one seen, with every step so you can see why.
 *
 * Each model call is a separate step (advance), so a run can be saved and carried on between
 * requests; makeOnePager simply runs the steps back to back.
 *
 * Model calls per attempt: 1 to generate + 2 to review, then 3 per revision. With the defaults
 * (2 attempts, 2 revisions each) the worst case is 18 calls; a first-time pass costs 3.
 */
import type { LLMClient } from "@/lib/ai/client";
import { generateDraft, reviseDraft } from "./generate";
import { judgeWithSkim, skim, type SkimResult } from "./judge";
import { withMeasurements } from "./render";
import { autoReview, finishReview } from "./review";
import { THRESHOLDS, type Review } from "./rubric";
import type { Draft, Intake, LibraryItem, Offer } from "./types";

export interface Step { kind: "generate" | "revise"; attempt: number; draft: Draft; review: Review }
export interface Result {
  status: "ship" | "best_effort";
  draft: Draft;
  review: Review;
  steps: Step[];
}

export interface MakeOptions {
  offer: Offer;
  intake: Intake;
  library: LibraryItem[];
  llm: LLMClient;
  maxAttempts?: number;
  maxRevisions?: number;
  /** Called after each step is reviewed, e.g. to log progress. */
  onStep?: (step: Step) => void;
}

/** Why a draft failed, as lines to steer the next attempt away from: failed gates, then criteria at 0. */
export function failureReasons(r: Review): string[] {
  return [
    ...r.gates.filter((g) => !g.pass).map((g) => `${g.id}: ${g.reason}`),
    ...r.scores.filter((s) => s.score === 0).map((s) => `${s.id}: ${s.reason}`),
  ];
}

/** Best draft seen: one that passed every gate with the highest total, else the latest. */
export function best(steps: Step[]): Step {
  const passing = steps.filter((s) => s.review.gates.every((g) => g.pass));
  return passing.length ? passing.reduce((a, b) => (b.review.total > a.review.total ? b : a)) : steps[steps.length - 1];
}

/* ---------------- one model call at a time ---------------- */

/**
 * Where a run is. Plain JSON, so it can be saved between steps and a run can carry on in another
 * process (each step is one model call, so no single request runs long).
 */
export interface RunState {
  next: "generate" | "revise" | "skim" | "judge" | "done";
  attempt: number;
  /** Revisions made in the current attempt. */
  revisions: number;
  avoid: string[];
  steps: Step[];
  /** The draft being reviewed, between its skim and judge calls. */
  current?: { kind: Step["kind"]; draft: Draft; skim?: SkimResult };
  result?: Result;
}

export type StepOptions = Omit<MakeOptions, "onStep"> & { onStep?: (step: Step) => void };

export function startState(): RunState {
  return { next: "generate", attempt: 1, revisions: 0, avoid: [], steps: [] };
}

/** A reviewed draft: record it, then decide whether to ship, revise, start over or stop. */
function conclude(s: RunState, o: StepOptions, kind: Step["kind"], draft: Draft, review: Review): RunState {
  const step: Step = { kind, attempt: s.attempt, draft, review };
  o.onStep?.(step);
  const steps = [...s.steps, step];
  const base = { ...s, steps, current: undefined };
  const maxAttempts = o.maxAttempts ?? 2;
  const maxRevisions = o.maxRevisions ?? THRESHOLDS.maxRevisions;

  if (review.decision === "ship") return { ...base, next: "done", result: { status: "ship", draft, review, steps } };
  if (review.decision === "revise" && s.revisions < maxRevisions) return { ...base, next: "revise" };
  if (s.attempt < maxAttempts) {
    return { ...base, next: "generate", attempt: s.attempt + 1, revisions: 0, avoid: failureReasons(review) };
  }
  const b = best(steps);
  return { ...base, next: "done", result: { status: "best_effort", draft: b.draft, review: b.review, steps } };
}

/** A new draft: run the code checks, and either conclude (a gate failed) or go on to the skim. */
function drafted(s: RunState, o: StepOptions, kind: Step["kind"], draft: Draft): RunState {
  const a = autoReview(draft, o.intake, o.library);
  if (a.final) return conclude(s, o, kind, a.draft, a.final);
  return { ...s, next: "skim", current: { kind, draft: a.draft } };
}

/** Does the next step, which is at most one model call, and returns the new state. */
export async function advance(s: RunState, o: StepOptions): Promise<RunState> {
  const { offer, intake, library, llm } = o;
  switch (s.next) {
    case "generate":
      return drafted(s, o, "generate", withMeasurements(await generateDraft(llm, offer, intake, library, s.avoid)));
    case "revise": {
      const last = s.steps[s.steps.length - 1];
      const draft = withMeasurements(await reviseDraft(llm, offer, intake, library, last.draft, last.review));
      return drafted({ ...s, revisions: s.revisions + 1 }, o, "revise", draft);
    }
    case "skim": {
      if (!s.current) throw new Error("Run state has no draft to skim");
      return { ...s, next: "judge", current: { ...s.current, skim: await skim(llm, s.current.draft) } };
    }
    case "judge": {
      const c = s.current;
      if (!c?.skim) throw new Error("Run state has no skimmed draft to judge");
      const a = autoReview(c.draft, intake, library);
      const review = finishReview(a.auto, await judgeWithSkim(llm, a.draft, intake, c.skim));
      return conclude(s, o, c.kind, a.draft, review);
    }
    case "done":
      return s;
  }
}

/** Short label for the step a state is about to do, e.g. for progress messages. */
export function stepLabel(s: RunState): string {
  const n = s.attempt > 1 ? ` (attempt ${s.attempt})` : "";
  return { generate: "Writing the draft", revise: `Revising (round ${s.revisions + 1})`, skim: "Five-second skim test", judge: "Scoring against the rubric", done: "Done" }[s.next] + n;
}

/* ---------------- all at once ---------------- */

export async function makeOnePager(o: MakeOptions): Promise<Result> {
  let s = startState();
  while (s.next !== "done") s = await advance(s, o);
  return s.result!;
}
