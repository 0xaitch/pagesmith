/**
 * Reviews a one-pager draft: lays it out to measure it, runs the auto checks, then (only if every
 * auto gate passes) the judge.
 * Hybrid criteria keep the lower of the two scores. The result says ship, revise (with the
 * criteria to fix) or regenerate.
 */
import type { LLMClient } from "@/lib/ai/client";
import { autoChecks } from "./checks";
import { judge, type Judged } from "./judge";
import { withMeasurements } from "./render";
import { CRITERIA, decide, RUBRIC_VERSION, type CriterionResult, type GateResult, type Review } from "./rubric";
import type { Draft, Intake, LibraryItem } from "./types";

function merge(auto: CriterionResult[], judged: CriterionResult[]): CriterionResult[] {
  return CRITERIA.map((c) => {
    const a = auto.find((s) => s.id === c.id);
    const j = judged.find((s) => s.id === c.id);
    if (a && j) {
      const low = a.score <= j.score ? a : j;
      return { id: c.id, score: low.score, reason: `Auto: ${a.reason}. Judge: ${j.reason}`, fix: low.fix, source: "both" as const };
    }
    return a ?? j ?? { id: c.id, score: 0 as const, reason: "Not scored", source: "auto" as const };
  });
}

/**
 * The free half of a review: measure the draft and run the code checks. If a gate fails, the
 * review is already final (regenerate); otherwise it needs the judge, via finishReview.
 */
export function autoReview(draft: Draft, intake: Intake, lib: LibraryItem[]): { draft: Draft; auto: ReturnType<typeof autoChecks>; final?: Review } {
  // Page count and white space come from the real layout unless the caller already measured them.
  const d = draft.render?.pageCount != null ? draft : withMeasurements(draft);
  const auto = autoChecks(d, intake, lib);
  // A failed auto gate means regenerate; no point paying for a judge call.
  if (auto.gates.some((g) => !g.pass)) {
    const scores = merge(auto.scores, []);
    return { draft: d, auto, final: { rubricVersion: RUBRIC_VERSION, gates: auto.gates, scores, ...decide(auto.gates, scores) } };
  }
  return { draft: d, auto };
}

/** Combines the code checks with the judge's verdict into the final review. */
export function finishReview(auto: ReturnType<typeof autoChecks>, j: Judged): Review & { skim?: unknown } {
  const gates: GateResult[] = auto.gates.map((g) =>
    g.id === "G3" ? { id: "G3", pass: g.pass && j.gate.pass, reason: `${g.reason}; judge: ${j.gate.reason}` } : g);
  const scores = merge(auto.scores, j.scores);
  return { rubricVersion: RUBRIC_VERSION, gates, scores, ...decide(gates, scores), skim: j.skim };
}

export async function reviewOnePager(draft: Draft, intake: Intake, lib: LibraryItem[], llm: LLMClient): Promise<Review & { skim?: unknown }> {
  const a = autoReview(draft, intake, lib);
  if (a.final) return a.final;
  return finishReview(a.auto, await judge(llm, a.draft, intake));
}
