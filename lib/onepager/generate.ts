/**
 * Writes a one-pager draft, and revises one after review. The model decides everything on the
 * page: which blocks, where they sit, their type sizes and colours, and their text. Its
 * instructions are built from the same rubric the review uses, so a draft aims at passing.
 */
import { z } from "zod";
import type { LLMClient } from "@/lib/ai/client";
import { FILLER } from "./checks";
import { CRITERIA, GATES, JOB_SHAPES, type Review } from "./rubric";
import { BlockRole, Draft, Zone, type Intake, type LibraryItem, type Offer } from "./types";

/* ---------------- what the model returns ---------------- */

// Structured output wants every field present, so optional values are nullable here.
export const GeneratedDraft = z.object({
  pageBackground: z.string().describe("#rrggbb"),
  blocks: z.array(z.object({
    id: z.string().describe("Short and unique, e.g. h, k1, p2, cta"),
    role: BlockRole,
    zone: Zone,
    text: z.string().describe("List items on separate lines"),
    fontPt: z.number(),
    color: z.string().nullable().describe("#rrggbb text colour, or null for the default dark text"),
    background: z.string().nullable().describe("#rrggbb block background, or null for the page background"),
    libraryRefs: z.array(z.string()).describe("Ids of every library item this block's claims come from"),
  })),
});
export type GeneratedDraft = z.infer<typeof GeneratedDraft>;

/** The model's draft as a Draft. Buyer details come from the intake, never from the model. */
export function toDraft(g: GeneratedDraft, intake: Intake, offer: Offer): Draft {
  return Draft.parse({
    job: intake.job,
    buyer: { company: intake.buyerCompany, role: intake.buyerRole, industry: intake.industry },
    pageBackground: g.pageBackground,
    brandColor: offer.brandColor,
    blocks: g.blocks.map((b) => ({
      ...b,
      color: b.color ?? undefined,
      background: b.background ?? undefined,
    })),
  });
}

/* ---------------- instructions ---------------- */

const criteria = CRITERIA.map((c) => `- ${c.id} ${c.name}: ${c.strong}.`).join("\n");
const gates = GATES.map((g) => `- ${g.id} ${g.name}.`).join("\n");
const jobs = Object.entries(JOB_SHAPES).map(([job, shape]) => `- ${job}: ${shape}.`).join("\n");

export const GENERATE_SYSTEM = `You write B2B sales one-pagers for one specific reader. Most one-pagers get a five-second skim and are dropped; yours must be worth reading for the person named in the intake. You decide everything on the page: which blocks it has, where each sits, its type size, its colours and its words.

The page
- A portrait page on a grid: rows top, middle, bottom; columns left, right, or full width (zones top_left, top_right, top_full, middle_left, middle_right, middle_full, bottom_left, bottom_right, bottom_full), plus a footer strip.
- Readers scan in an F shape. Put the headline in top_left or top_full, the key number in the top row, and the call to action in bottom_right or bottom_full.
- One element must dominate: the headline (or the key number) is the largest type on the page, at least 1.25 times the next largest. Typical sizes: headline 26-34pt, key number 20-28pt, body 10-12pt, footer 7-9pt. Nothing but the footer below 9pt.
- Leave room. At most 3 "point" blocks, no block listing more than 3 lines (comparison and talking_points blocks may list more), no paragraph longer than about 3 printed lines, about 300 words in all and never more than 450.
- Colours: text dark on light or light on dark, meeting WCAG AA contrast (4.5:1, or 3:1 at 18pt and above). Use the brand colour if one is given, plus at most two other accent colours. Greys don't count as accents.

Truth
- Use only facts from the content library. Every number on the page must appear in a library item, written as it is there. Customer names and quotes must come from the library, quotes word for word in quotation marks.
- Every block with role key_metric or proof must list the ids of the library items it draws on in libraryRefs, and any other block that states a library fact should too.
- If the library has no fact for something, leave it out. Never invent a number, customer, quote or result.
- Don't put numbers in the call to action or footer that would read as claims.

Writing
- Write for the reader's role and in their words; use the pain quote from the intake when there is one. Name the buyer's company on the page.
- Bottom line first: the headline states the outcome or pain relief in the reader's terms, not the product's name.
- Talk to the reader: use "you" and "your" well over half as often again as "we" and "our".
- Don't use these words: ${FILLER.join(", ")}.
- Exactly one ask on the whole page: the call to action, saying what happens, with whom, and when. Use the next step from the intake if one is given. No other asks anywhere (no "visit our site", "download", "follow us").

What each job needs
${jobs}

Gates: a draft that fails any one is thrown away
${gates}

How the draft is scored (2 = full marks)
${criteria}

Return the page as blocks. Don't add commentary.`;

const libraryText = (lib: LibraryItem[]) => lib.map((i) =>
  `[${i.id}] (${i.kind}${i.customer ? `, ${i.customer}` : ""}${i.industry ? `, ${i.industry}` : ""}${i.size ? `, ${i.size}` : ""}) ${i.text}`).join("\n");

export function generatePrompt(offer: Offer, intake: Intake, lib: LibraryItem[], avoid: string[] = []): string {
  return `OFFER
Seller: ${offer.seller}
Product: ${offer.product}
What it is: ${offer.summary}
Brand colour: ${offer.brandColor ?? "none given"}

READER
${intake.buyerRole} at ${intake.buyerCompany} (${intake.industry}${intake.size ? `, ${intake.size}` : ""})
Job of this page: ${intake.job}
Pain: ${intake.pain}${intake.painQuote ? `\nPain in their words: "${intake.painQuote}"` : ""}
Main objection: ${intake.objection ?? "none recorded"}
Why now: ${intake.trigger ?? "none recorded"}
Alternatives they're considering: ${intake.competitors.length ? intake.competitors.join(", ") : "none recorded"}
Proposed next step: ${intake.nextStep ?? "none given; propose a specific one with a timeframe"}

CONTENT LIBRARY (the only facts you may use)
${libraryText(lib)}${avoid.length ? `

AN EARLIER DRAFT FAILED FOR THESE REASONS. Don't repeat them:
${avoid.map((a) => `- ${a}`).join("\n")}` : ""}`;
}

export const REVISE_SYSTEM = `${GENERATE_SYSTEM}

You are now revising a draft that a reviewer scored. Fix every listed problem, using the reviewer's suggested fix where it works. Keep everything the reviewer didn't flag as it is unless a fix requires changing it. Return the whole page.`;

export function revisePrompt(offer: Offer, intake: Intake, lib: LibraryItem[], draft: Draft, review: Review): string {
  const problems = [
    ...review.gates.filter((g) => !g.pass).map((g) => `${g.id} failed: ${g.reason}`),
    ...review.scores.filter((s) => s.score < 2).map((s) => {
      const c = CRITERIA.find((x) => x.id === s.id);
      return `${s.id} ${c?.name ?? ""} scored ${s.score}/2: ${s.reason}${s.fix ? ` Suggested fix: ${s.fix}` : ""}`;
    }),
  ];
  const current = { pageBackground: draft.pageBackground, blocks: draft.blocks };
  return `${generatePrompt(offer, intake, lib)}

CURRENT DRAFT (scored ${review.total}/100)
${JSON.stringify(current, null, 1)}

PROBLEMS TO FIX
${problems.map((p) => `- ${p}`).join("\n")}`;
}

/* ---------------- calls ---------------- */

// A full page plus the model's thinking; well above the size of the page itself.
const MAX_TOKENS = 16000;

export async function generateDraft(llm: LLMClient, offer: Offer, intake: Intake, lib: LibraryItem[], avoid: string[] = []): Promise<Draft> {
  const g = await llm.generateObject({ system: GENERATE_SYSTEM, prompt: generatePrompt(offer, intake, lib, avoid), schema: GeneratedDraft, maxTokens: MAX_TOKENS });
  return toDraft(g, intake, offer);
}

export async function reviseDraft(llm: LLMClient, offer: Offer, intake: Intake, lib: LibraryItem[], draft: Draft, review: Review): Promise<Draft> {
  const g = await llm.generateObject({ system: REVISE_SYSTEM, prompt: revisePrompt(offer, intake, lib, draft, review), schema: GeneratedDraft, maxTokens: MAX_TOKENS });
  return toDraft(g, intake, offer);
}
