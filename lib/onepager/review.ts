/**
 * Reviews a one-pager draft: auto checks first, then (only if every auto gate passes) the judge.
 * Hybrid criteria keep the lower of the two scores. The result says ship, revise (with the
 * criteria to fix) or regenerate.
 */
import type { LLMClient } from "@/lib/ai/client";
import { autoChecks } from "./checks";
import { judge } from "./judge";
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

export async function reviewOnePager(d: Draft, intake: Intake, lib: LibraryItem[], llm: LLMClient): Promise<Review & { skim?: unknown }> {
  const auto = autoChecks(d, intake, lib);

  // A failed auto gate means regenerate; no point paying for a judge call.
  if (auto.gates.some((g) => !g.pass)) {
    const scores = merge(auto.scores, []);
    return { rubricVersion: RUBRIC_VERSION, gates: auto.gates, scores, ...decide(auto.gates, scores) };
  }

  const j = await judge(llm, d, intake);
  const gates: GateResult[] = auto.gates.map((g) =>
    g.id === "G3" ? { id: "G3", pass: g.pass && j.gate.pass, reason: `${g.reason}; judge: ${j.gate.reason}` } : g);
  const scores = merge(auto.scores, j.scores);
  return { rubricVersion: RUBRIC_VERSION, gates, scores, ...decide(gates, scores), skim: j.skim };
}
