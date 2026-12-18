/**
 * The rubric's model-judged half. Two calls:
 *  1. A blind skim: the model sees only the top zone (headline, key number) and the call to action
 *     and says what it thinks is offered. It never sees the intake, so it can't fill gaps from it.
 *  2. The judge: sees the intake, the whole draft and the skim, and scores the judged criteria.
 * Anchors come from rubric.ts, so the prompt and the scoring never drift apart.
 */
import { z } from "zod";
import type { LLMClient } from "@/lib/ai/client";
import { CRITERIA, JOB_SHAPES, RUBRIC_VERSION, type CriterionResult, type GateResult, type Score } from "./rubric";
import type { Block, Draft, Intake } from "./types";

export const JUDGED_IDS = CRITERIA.filter((c) => c.method !== "auto").map((c) => c.id);

/* ---------------- 1. blind skim (5-second test, D1) ---------------- */

export const SkimResult = z.object({
  offer: z.string().describe("What is being offered, in one sentence"),
  audience: z.string().describe("Who it is for: role and kind of company"),
  nextStep: z.string().describe("What the reader is asked to do next, or 'unclear'"),
});
export type SkimResult = z.infer<typeof SkimResult>;

export const SKIM_SYSTEM = `You are a busy executive glancing at a one-pager for five seconds. You see only the text below, which is everything your eye catches in that time. Answer from it alone. Do not guess or fill in what isn't there: if something can't be told from the text, write "unclear".`;

const ZONE_ORDER = ["top_left", "top_full", "top_right", "middle_left", "middle_full", "middle_right", "bottom_left", "bottom_full", "bottom_right", "footer"];
const inReadingOrder = (blocks: Block[]) =>
  [...blocks].sort((a, b) => ZONE_ORDER.indexOf(a.zone) - ZONE_ORDER.indexOf(b.zone) || b.fontPt - a.fontPt);

/** What a skimmer sees: the top band and the call to action. */
export function skimText(d: Draft): string {
  return inReadingOrder(d.blocks.filter((b) => b.zone.startsWith("top_") || b.role === "cta"))
    .map((b) => b.text).join("\n\n");
}

/* ---------------- 2. judge ---------------- */

export const JudgeResult = z.object({
  g3: z.object({
    pass: z.boolean(),
    reason: z.string().describe("Every ask you found on the page, quoted"),
  }),
  scores: z.array(z.object({
    id: z.string(),
    evidence: z.string().describe("Exact text from the draft the score rests on, quoted; or 'none'"),
    score: z.number().int().min(0).max(2),
    reason: z.string().describe("One sentence"),
    fix: z.string().describe("For a score below 2: one concrete edit. Otherwise empty."),
  })),
});
export type JudgeResult = z.infer<typeof JudgeResult>;

const anchors = CRITERIA.filter((c) => JUDGED_IDS.includes(c.id))
  .map((c) => `${c.id}. ${c.name}\n    2 = ${c.strong}\n    1 = partly there: present but generic, incomplete or weak\n    0 = ${c.missing}`)
  .join("\n");

export const JUDGE_SYSTEM = `You review B2B sales one-pagers before they reach a buyer. You score against a fixed rubric (v${RUBRIC_VERSION}). You are strict: a score of 2 means a demanding sales leader would not change anything about that criterion. When unsure between two scores, give the lower one.

How to score
- Score every criterion listed below, 0, 1 or 2, using the anchors. Do not score anything else.
- Quote the exact text from the draft that your score rests on, in "evidence". If nothing on the page supports the criterion, write "none" and score 0.
- Judge the page as the named buyer would read it, given the intake. Not as the seller would.
- For any score below 2, give one concrete edit in "fix": what to change and to what. Never "make it better" or "add more detail".
- The draft is given as blocks with a role, a page zone and a type size. Zones run top to bottom, left to right. A larger type size means more prominent.
- Do not check whether numbers or customer names are real. That is checked separately.

Special instructions
- A1: the headline is the block with role "headline". It must name the intake's pain or the outcome the buyer wants. A product or company name as the headline scores 0.
- A2: ask whether the page would need rewriting before it could go to a different role. If not, score 0.
- A4: the job is in the intake. ${Object.entries(JOB_SHAPES).map(([job, shape]) => `${job} = ${shape}`).join(". ")}.
- B1: read only the first 15 words of the page in reading order. Score 2 if the main conclusion is there.
- B3: a number counts only if it measures an outcome tied to the buyer's pain, not a vendor fact (team size, years in business).
- D1: you are given a blind skim: what a reader with no context understood from the top zone and the call to action alone. Compare its offer, audience and next step with the intake. Count how many of the three are correct and specific. 3 correct = 2, 2 correct = 1, 0 or 1 correct = 0.
- D3: from the type sizes and roles, is there one element the eye goes to first? Two or more elements competing for it scores at most 1.
- E1: score 2 only if the call to action says what happens, with whom on the buyer's side or the seller's, and when (a date or a week). "Book a demo" scores 0.
- G3 (pass/fail): list every ask on the page, including soft ones in body text ("download our guide", "visit our site", "follow us"). Pass only if there is exactly one.

Criteria
${anchors}`;

export function judgePrompt(d: Draft, intake: Intake, skim: SkimResult): string {
  const blocks = inReadingOrder(d.blocks)
    .map((b) => `[${b.id}] role=${b.role} zone=${b.zone} size=${b.fontPt}pt\n${b.text}`)
    .join("\n\n");
  return `INTAKE
Buyer: ${intake.buyerRole} at ${intake.buyerCompany} (${intake.industry}${intake.size ? `, ${intake.size}` : ""})
Job of this one-pager: ${intake.job}
Pain: ${intake.pain}${intake.painQuote ? `\nPain in the buyer's words: "${intake.painQuote}"` : ""}
Main objection: ${intake.objection ?? "none recorded"}
Why now: ${intake.trigger ?? "none recorded"}
Alternatives they are considering: ${intake.competitors.length ? intake.competitors.join(", ") : "none recorded"}

BLIND SKIM (for D1)
Offer understood: ${skim.offer}
Audience understood: ${skim.audience}
Next step understood: ${skim.nextStep}

DRAFT (in reading order)
${blocks}

Score these criteria: ${JUDGED_IDS.join(", ")}. Then decide G3.`;
}

/* ---------------- running it ---------------- */

export interface Judged { gate: GateResult; scores: CriterionResult[]; skim: SkimResult }

/** Call 1: the blind skim. */
export function skim(llm: LLMClient, d: Draft): Promise<SkimResult> {
  // Limits include the model's thinking, so they sit well above the size of the answer itself.
  return llm.generateObject({ system: SKIM_SYSTEM, prompt: skimText(d), schema: SkimResult, maxTokens: 8000 });
}

/** Call 2: the judge, given the skim from call 1. */
export async function judgeWithSkim(llm: LLMClient, d: Draft, intake: Intake, sk: SkimResult): Promise<Judged> {
  const out = await llm.generateObject({ system: JUDGE_SYSTEM, prompt: judgePrompt(d, intake, sk), schema: JudgeResult, maxTokens: 16000 });

  const byId = new Map(out.scores.map((s) => [s.id, s]));
  const scores = JUDGED_IDS.map((id): CriterionResult => {
    const s = byId.get(id);
    if (!s) return { id, score: 0, reason: "Judge returned no score for this criterion", source: "judge" };
    const score = Math.max(0, Math.min(2, Math.round(s.score))) as Score;
    return { id, score, reason: `${s.reason} Evidence: ${s.evidence}`, fix: score < 2 && s.fix ? s.fix : undefined, source: "judge" };
  });
  return { gate: { id: "G3", pass: out.g3.pass, reason: out.g3.reason }, scores, skim: sk };
}

/** Both calls in a row. */
export async function judge(llm: LLMClient, d: Draft, intake: Intake): Promise<Judged> {
  return judgeWithSkim(llm, d, intake, await skim(llm, d));
}
