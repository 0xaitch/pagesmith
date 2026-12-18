/**
 * Makes a one-pager: generate, review, revise the weak criteria (up to the rubric's limit), and
 * start over with the failure reasons if it still doesn't pass. Returns the first draft that
 * ships, or the best one seen, with every step so you can see why.
 *
 * Model calls per attempt: 1 to generate + 2 to review, then 3 per revision. With the defaults
 * (2 attempts, 2 revisions each) the worst case is 18 calls; a first-time pass costs 3.
 */
import type { LLMClient } from "@/lib/ai/client";
import { generateDraft, reviseDraft } from "./generate";
import { withMeasurements } from "./render";
import { reviewOnePager } from "./review";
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
function best(steps: Step[]): Step {
  const passing = steps.filter((s) => s.review.gates.every((g) => g.pass));
  return passing.length ? passing.reduce((a, b) => (b.review.total > a.review.total ? b : a)) : steps[steps.length - 1];
}

export async function makeOnePager(o: MakeOptions): Promise<Result> {
  const { offer, intake, library, llm, maxAttempts = 2, maxRevisions = THRESHOLDS.maxRevisions } = o;
  const steps: Step[] = [];
  const record = (s: Step) => { steps.push(s); o.onStep?.(s); return s; };
  let avoid: string[] = [];

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    let draft = withMeasurements(await generateDraft(llm, offer, intake, library, avoid));
    let review = await reviewOnePager(draft, intake, library, llm);
    record({ kind: "generate", attempt, draft, review });

    for (let n = 0; review.decision === "revise" && n < maxRevisions; n++) {
      draft = withMeasurements(await reviseDraft(llm, offer, intake, library, draft, review));
      review = await reviewOnePager(draft, intake, library, llm);
      record({ kind: "revise", attempt, draft, review });
    }

    if (review.decision === "ship") return { status: "ship", draft, review, steps };
    avoid = failureReasons(review);
  }

  const b = best(steps);
  return { status: "best_effort", draft: b.draft, review: b.review, steps };
}
