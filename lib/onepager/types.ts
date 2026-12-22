import { z } from "zod";

/**
 * Inputs and drafts for the one-pager generator. A draft is kept as structured blocks (not
 * HTML) so the review can check placement, type sizes and sources before anything is rendered.
 */

/** What the one-pager is for, from intake (Jobs to Be Done). */
export const Job = z.enum(["executive_brief", "champion_kit", "technical_fit", "comparison", "recap"]);
export type Job = z.infer<typeof Job>;

/** Who will read it and what they care about (MEDDICC-style intake). Only company, role and pain are required. */
export const Intake = z.object({
  buyerCompany: z.string(),
  buyerRole: z.string(), // as given, e.g. "CFO", "Head of Platform"
  industry: z.string().default(""), // blank when not given; checks that need it say so
  size: z.string().optional(), // e.g. "50-200", "series B"
  job: Job,
  pain: z.string(),
  painQuote: z.string().optional(), // the buyer's own words, if captured
  objection: z.string().optional(),
  trigger: z.string().optional(), // why now: audit, raise, incident nearby...
  competitors: z.array(z.string()).default([]),
  nextStep: z.string().optional(), // the seller's proposed next step, e.g. "30-min scoping call, week of Jan 12"
});
export type Intake = z.infer<typeof Intake>;

/** Who is selling what. The page is about the buyer, but it has to know what it is offering. */
export const Offer = z.object({
  seller: z.string(),
  product: z.string(),
  summary: z.string(), // one or two plain sentences: what it does and for whom
  brandColor: z.string().optional(), // #rrggbb
});
export type Offer = z.infer<typeof Offer>;

/** One approved fact the generator may use. Nothing outside the library may appear as a claim. */
export const LibraryItem = z.object({
  id: z.string(),
  kind: z.enum(["metric", "case_study", "quote", "logo", "feature", "objection_answer"]),
  text: z.string(),
  customer: z.string().optional(),
  industry: z.string().optional(),
  size: z.string().optional(),
  source: z.string(), // where the claim comes from; required so every number can be traced
});
export type LibraryItem = z.infer<typeof LibraryItem>;

export const BlockRole = z.enum([
  "headline", "subhead", "key_metric", "point", "proof", "objection", "why_now",
  "talking_points", "comparison", "body", "cta", "footer",
]);
export type BlockRole = z.infer<typeof BlockRole>;

/** Page grid: rows top/middle/bottom, columns left/right/full. "footer" is the strip under it. */
export const Zone = z.enum([
  "top_left", "top_right", "top_full",
  "middle_left", "middle_right", "middle_full",
  "bottom_left", "bottom_right", "bottom_full",
  "footer",
]);
export type Zone = z.infer<typeof Zone>;

export const Block = z.object({
  id: z.string(),
  role: BlockRole,
  zone: Zone,
  text: z.string(), // list items on separate lines
  fontPt: z.number(),
  color: z.string().optional(), // #rrggbb
  background: z.string().optional(), // #rrggbb; page background if omitted
  libraryRefs: z.array(z.string()).default([]),
});
export type Block = z.infer<typeof Block>;

export const Draft = z.object({
  job: Job,
  buyer: z.object({ company: z.string(), role: z.string(), industry: z.string() }),
  blocks: z.array(Block),
  pageBackground: z.string().default("#ffffff"),
  brandColor: z.string().optional(),
  /** Measured after rendering, when available; otherwise some checks estimate. */
  render: z.object({ pageCount: z.number(), whitespaceRatio: z.number() }).partial().optional(),
});
export type Draft = z.infer<typeof Draft>;

/** "CFO at Northwind Bank (Fintech, 200-500)", leaving out whatever wasn't given. */
export function buyerLine(i: Pick<Intake, "buyerRole" | "buyerCompany" | "industry" | "size">): string {
  const extra = [i.industry, i.size].filter(Boolean).join(", ");
  return `${i.buyerRole} at ${i.buyerCompany}${extra ? ` (${extra})` : ""}`;
}
