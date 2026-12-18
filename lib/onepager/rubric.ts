/**
 * One-Pager Quality Rubric v0.1. Gates are pass/fail and come first; criteria score 0/1/2 and
 * are worth weight × score ÷ 2 points, out of 100. "hybrid" criteria get both an auto score and
 * a judge score, and keep the lower of the two.
 */

export type Method = "auto" | "judge" | "hybrid";

export interface GateDef { id: string; name: string; method: Method }
export interface CriterionDef {
  id: string;
  group: "A" | "B" | "C" | "D" | "E";
  name: string;
  weight: number;
  method: Method;
  strong: string; // what a 2 looks like
  missing: string; // what a 0 looks like
}

export const RUBRIC_VERSION = "0.1";

/** What each job's page must contain (A4). Shared by the generator and the judge. */
export const JOB_SHAPES: Record<string, string> = {
  executive_brief: "the outcome, a few numbers, the cost of doing nothing",
  champion_kit: "talking points and answers to pushback that the champion can reuse internally",
  technical_fit: "how it fits the buyer's stack, requirements, security posture",
  comparison: "a side-by-side against the alternatives, total cost, switching risk",
  recap: "the buyer's own words reflected back, the proposed scope, the next step",
};

export const GATES: GateDef[] = [
  { id: "G1", name: "Fits on one page", method: "auto" },
  { id: "G2", name: "Every number is sourced from the library", method: "auto" },
  { id: "G3", name: "Exactly one call to action", method: "hybrid" },
  { id: "G4", name: "No invented claims, customers or quotes", method: "auto" },
  { id: "G5", name: "Buyer details correct", method: "auto" },
];

export const CRITERIA: CriterionDef[] = [
  { id: "A1", group: "A", name: "Headline names the buyer's pain or outcome", weight: 10, method: "judge",
    strong: "Uses the pain from intake, ideally in the buyer's own words", missing: "Product name or a generic claim" },
  { id: "A2", group: "A", name: "Written for the reader's role", weight: 8, method: "judge",
    strong: "Concerns, vocabulary and depth match the role (a CFO gets cost and risk, an engineer gets integration)", missing: "Could be handed to any role unchanged" },
  { id: "A3", group: "A", name: "Main objection is answered", weight: 6, method: "judge",
    strong: "The objection from intake is dealt with directly, without fuss", missing: "Ignored" },
  { id: "A4", group: "A", name: "Serves the job", weight: 6, method: "judge",
    strong: "Structure matches the job (a champion kit has talking points, a comparison has a side-by-side)", missing: "Generic brochure layout" },

  { id: "B1", group: "B", name: "Bottom line up front", weight: 8, method: "judge",
    strong: "The conclusion is in the first ~15 words", missing: "The conclusion is buried or missing" },
  { id: "B2", group: "B", name: "Clean supporting points", weight: 6, method: "judge",
    strong: "About 3 points, no overlap, each backs the headline", missing: "A list of features" },
  { id: "B3", group: "B", name: "Value is quantified", weight: 8, method: "hybrid",
    strong: "At least one sourced outcome metric tied to the buyer's pain", missing: "Only adjectives (faster, robust)" },
  { id: "B4", group: "B", name: "Relevant proof", weight: 5, method: "auto",
    strong: "Proof from a peer in the same industry", missing: "No proof, or an unrelated customer" },
  { id: "B5", group: "B", name: "Why now", weight: 3, method: "judge",
    strong: "Cost of doing nothing or a trigger is stated", missing: "No urgency" },

  { id: "C1", group: "C", name: "Buyer language, not vendor jargon", weight: 4, method: "judge",
    strong: "Plain terms the buyer uses", missing: "Internal product names and unexplained acronyms" },
  { id: "C2", group: "C", name: "\"You\" outweighs \"we\"", weight: 3, method: "auto",
    strong: "you/your to we/our ratio ≥ 1.5", missing: "Ratio < 0.75" },
  { id: "C3", group: "C", name: "No filler", weight: 3, method: "auto",
    strong: "0–1 empty words", missing: "4 or more" },

  { id: "D1", group: "D", name: "Passes the 5-second test", weight: 7, method: "judge",
    strong: "From the top zone alone, a reader gets the offer, the audience and the next step", missing: "0–1 of the three" },
  { id: "D2", group: "D", name: "F-pattern placement", weight: 4, method: "auto",
    strong: "Headline top-left, key number in the top band, call to action bottom-right", missing: "Key elements where readers skip" },
  { id: "D3", group: "D", name: "One focal point", weight: 4, method: "hybrid",
    strong: "One clearly dominant element", missing: "Several competing large elements" },
  { id: "D4", group: "D", name: "White space and chunking", weight: 3, method: "auto",
    strong: "≥ 30% empty space, lists of ≤ 3 items, no paragraph over 3 lines", missing: "A wall of text" },
  { id: "D5", group: "D", name: "Readable", weight: 2, method: "auto",
    strong: "Body ≥ 9pt, WCAG AA contrast, ≤ 2 colours plus the brand colour", missing: "Fails any of these" },

  { id: "E1", group: "E", name: "Specific call to action", weight: 10, method: "judge",
    strong: "Says what, with whom and when", missing: "\"Contact us\"" },
];

export const THRESHOLDS = { ship: 80, revise: 65, maxRevisions: 2 } as const;

export type Score = 0 | 1 | 2;
export interface GateResult { id: string; pass: boolean; reason: string }
export interface CriterionResult { id: string; score: Score; reason: string; fix?: string; source: "auto" | "judge" | "both" }

export interface Review {
  rubricVersion: string;
  gates: GateResult[];
  scores: CriterionResult[];
  total: number;
  decision: "ship" | "revise" | "regenerate";
  reviseIds: string[];
}

export function total(scores: CriterionResult[]): number {
  const byId = new Map(scores.map((s) => [s.id, s.score]));
  const pts = CRITERIA.reduce((sum, c) => sum + (c.weight * (byId.get(c.id) ?? 0)) / 2, 0);
  return Math.round(pts * 10) / 10;
}

/** Gate failure means regenerate; otherwise the total decides. */
export function decide(gates: GateResult[], scores: CriterionResult[]): Pick<Review, "total" | "decision" | "reviseIds"> {
  const t = total(scores);
  const reviseIds = scores.filter((s) => s.score < 2).map((s) => s.id);
  if (gates.some((g) => !g.pass)) return { total: t, decision: "regenerate", reviseIds };
  const decision = t >= THRESHOLDS.ship ? "ship" : t >= THRESHOLDS.revise ? "revise" : "regenerate";
  return { total: t, decision, reviseIds: decision === "ship" ? [] : reviseIds };
}
