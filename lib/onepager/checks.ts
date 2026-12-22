/**
 * The rubric's deterministic checks. They need no model, run on every draft, and run first:
 * a failed gate here means the draft is regenerated without paying for a judge call.
 */
import type { CriterionResult, GateResult, Score } from "./rubric";
import type { Block, Draft, Intake, LibraryItem } from "./types";

const norm = (s: string) => s.toLowerCase().replace(/[‘’]/g, "'").replace(/\s+/g, " ").trim();
const content = (d: Draft) => d.blocks.filter((b) => b.role !== "footer");
const words = (s: string) => s.split(/\s+/).filter(Boolean).length;

/* ---------------- numbers ---------------- */

/** Standard names that contain digits but are not claims. */
const NOT_CLAIMS = /\b(?:soc\s?[12]|iso\s?\/?\s?(?:iec\s?)?\d{4,5}|pci[- ]dss(?:\s?v?\d(?:\.\d)?)?|nist\s?(?:csf\s?)?\d(?:\.\d)?|sp\s?800-\d+|l[123]|layer\s?[123]|web[23]|24\/7|erc-?\d+|tls\s?1\.\d|owasp top 10)\b/gi;
const NUMBER = /[$€£]?\d[\d,]*(?:\.\d+)?\s?(?:%|x\b|×|k\b|m\b|bn\b|b\b)?/gi;

/** Numbers that read as claims, as their digits ("$1,200" -> "1200"). Small bare integers and years are skipped. */
export function claimNumbers(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.replace(NOT_CLAIMS, " ").match(NUMBER) ?? []) {
    const core = raw.replace(/[^\d.]/g, "").replace(/\.$/, "");
    const hasUnit = /[$€£%x×kmb]/i.test(raw);
    if (!hasUnit && /^\d+$/.test(core) && (Number(core) <= 10 || /^(?:19|20)\d\d$/.test(core))) continue;
    out.push(core);
  }
  return out;
}

const libraryNumbers = (lib: LibraryItem[]) => new Set(lib.flatMap((i) => claimNumbers(i.text)));

/* ---------------- colour ---------------- */

function rgb(hex: string): [number, number, number] | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function luminance([r, g, b]: [number, number, number]) {
  const ch = (c: number) => { const s = c / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b);
}
/** WCAG 2 contrast ratio, or null if a colour can't be read. */
export function contrast(fg: string, bg: string): number | null {
  const a = rgb(fg), b = rgb(bg);
  if (!a || !b) return null;
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}
const isNeutral = (hex: string) => { const c = rgb(hex); return !c || Math.max(...c) - Math.min(...c) < 24; };

/* ---------------- gates ---------------- */

const WORD_LIMIT = 450; // above this a one-pager almost never fits, used when no render is available

export function gateOnePage(d: Draft): GateResult {
  if (d.render?.pageCount != null)
    return { id: "G1", pass: d.render.pageCount <= 1, reason: `Rendered to ${d.render.pageCount} page(s)` };
  const n = d.blocks.reduce((s, b) => s + words(b.text), 0);
  return { id: "G1", pass: n <= WORD_LIMIT, reason: `Estimated from ${n} words (limit ${WORD_LIMIT}); no render measured` };
}

export function gateNumbersSourced(d: Draft, lib: LibraryItem[]): GateResult {
  const known = libraryNumbers(lib);
  const bad = d.blocks
    .filter((b) => b.role !== "cta" && b.role !== "footer") // dates, durations and badges, not claims
    .flatMap((b) => claimNumbers(b.text).filter((n) => !known.has(n)).map((n) => `${n} in ${b.id}`));
  return { id: "G2", pass: bad.length === 0, reason: bad.length ? `Not in the library: ${bad.join(", ")}` : "All numbers sourced" };
}

/** Auto half of G3: exactly one CTA block. The judge also looks for extra asks hidden in other text. */
export function gateOneCta(d: Draft): GateResult {
  const n = d.blocks.filter((b) => b.role === "cta").length;
  return { id: "G3", pass: n === 1, reason: `${n} call-to-action block(s)` };
}

const QUOTED = /["“]([^"”]{12,})["”]/g;

export function gateNoInventions(d: Draft, lib: LibraryItem[]): GateResult {
  const ids = new Set(lib.map((i) => i.id));
  const problems: string[] = [];
  for (const b of d.blocks) {
    for (const r of b.libraryRefs) if (!ids.has(r)) problems.push(`${b.id} cites unknown item "${r}"`);
    if ((b.role === "proof" || b.role === "key_metric") && b.libraryRefs.length === 0)
      problems.push(`${b.id} (${b.role}) cites no library item`);
    for (const [, q] of b.text.matchAll(QUOTED))
      if (!lib.some((i) => norm(i.text).includes(norm(q)))) problems.push(`${b.id} quotes text not in the library: "${q.slice(0, 40)}…"`);
  }
  return { id: "G4", pass: problems.length === 0, reason: problems.length ? problems.join("; ") : "Every claim traces to the library" };
}

export function gateBuyer(d: Draft, intake: Intake): GateResult {
  const problems: string[] = [];
  if (norm(d.buyer.company) !== norm(intake.buyerCompany)) problems.push(`company "${d.buyer.company}" ≠ "${intake.buyerCompany}"`);
  if (norm(d.buyer.role) !== norm(intake.buyerRole)) problems.push(`role "${d.buyer.role}" ≠ "${intake.buyerRole}"`);
  if (norm(d.buyer.industry) !== norm(intake.industry)) problems.push(`industry "${d.buyer.industry}" ≠ "${intake.industry}"`);
  if (!d.blocks.some((b) => norm(b.text).includes(norm(intake.buyerCompany)))) problems.push("buyer's company is never named on the page");
  return { id: "G5", pass: problems.length === 0, reason: problems.length ? problems.join("; ") : "Buyer details match intake" };
}

/* ---------------- scored criteria ---------------- */

const r = (id: string, score: Score, reason: string, fix?: string): CriterionResult =>
  ({ id, score, reason, fix: score < 2 ? fix : undefined, source: "auto" });

/** Auto half of B3: a sourced number in a claim block. The judge decides whether it is tied to the pain. */
export function quantified(d: Draft, lib: LibraryItem[]): CriterionResult {
  const known = libraryNumbers(lib);
  const hit = d.blocks.find((b) => ["key_metric", "point", "proof", "headline", "subhead"].includes(b.role)
    && claimNumbers(b.text).some((n) => known.has(n)));
  return hit ? r("B3", 2, `Sourced metric in ${hit.id}`)
    : r("B3", 0, "No sourced outcome metric on the page", "Add a key_metric block from a library metric tied to the pain");
}

export function relevantProof(d: Draft, lib: LibraryItem[], intake: Intake): CriterionResult {
  const items = d.blocks.filter((b) => b.role === "proof").flatMap((b) => b.libraryRefs)
    .map((id) => lib.find((i) => i.id === id)).filter((i): i is LibraryItem => !!i);
  if (!items.length) return r("B4", 0, "No proof block", "Add a case study from the same industry");
  const same = (a?: string, b?: string) => !!a && !!b && (norm(a).includes(norm(b)) || norm(b).includes(norm(a)));
  if (!intake.industry && !intake.size) return r("B4", 1, "Can't tell if the proof is from a peer: the buyer's industry wasn't given", "Add the buyer's industry to check the proof fits");
  if (items.some((i) => same(i.industry, intake.industry))) return r("B4", 2, `Peer proof from ${intake.industry}`);
  if (items.some((i) => same(i.size, intake.size))) return r("B4", 1, "Proof matches size but not industry", `Swap in a ${intake.industry} case study if the library has one`);
  return r("B4", 0, "Proof is from an unrelated industry and size", `Use a ${intake.industry} case study`);
}

export function youOverWe(d: Draft): CriterionResult {
  const text = content(d).map((b) => b.text).join(" ");
  const you = (text.match(/\byou(?:r|rs)?\b/gi) ?? []).length;
  const we = (text.match(/\b(?:we|our|ours)\b/gi) ?? []).length;
  const ratio = we === 0 ? (you > 0 ? Infinity : 1) : you / we;
  const score: Score = ratio >= 1.5 ? 2 : ratio >= 0.75 ? 1 : 0;
  return r("C2", score, `you/your ${you}, we/our ${we}`, "Rewrite sentences about the vendor as outcomes for the buyer");
}

export const FILLER = [
  "leading", "industry-leading", "world-class", "best-in-class", "seamless", "seamlessly", "cutting-edge",
  "state-of-the-art", "next-gen", "next-generation", "innovative", "revolutionary", "game-changing",
  "robust", "holistic", "synergy", "unparalleled", "comprehensive", "end-to-end", "powerful", "leverage",
];
export function noFiller(d: Draft): CriterionResult {
  const text = norm(content(d).map((b) => b.text).join(" "));
  const found = FILLER.filter((w) => new RegExp(`(?<![\\w-])${w}(?![\\w-])`).test(text));
  const score: Score = found.length <= 1 ? 2 : found.length <= 3 ? 1 : 0;
  return r("C3", score, found.length ? `Filler: ${found.join(", ")}` : "No filler", "Replace each filler word with the fact it stands in for, or cut it");
}

export function fPattern(d: Draft): CriterionResult {
  const by = (role: Block["role"]) => d.blocks.filter((b) => b.role === role);
  const checks = [
    { ok: by("headline").some((b) => b.zone === "top_left" || b.zone === "top_full"), msg: "headline not top-left" },
    { ok: by("key_metric").some((b) => b.zone.startsWith("top_")), msg: "no key number in the top band" },
    { ok: by("cta").some((b) => b.zone === "bottom_right" || b.zone === "bottom_full"), msg: "call to action not bottom-right" },
  ];
  const misses = checks.filter((c) => !c.ok).map((c) => c.msg);
  const score: Score = misses.length === 0 ? 2 : misses.length === 1 ? 1 : 0;
  return r("D2", score, misses.length ? misses.join("; ") : "Headline, key number and CTA where the eye lands", "Move: " + misses.join(", "));
}

/** Auto half of D3: the headline is the single largest type, clearly ahead of the next. */
export function focalPoint(d: Draft): CriterionResult {
  const sizes = content(d).map((b) => ({ b, pt: b.fontPt })).sort((x, y) => y.pt - x.pt);
  const [first, second] = sizes;
  if (!first) return r("D3", 0, "Empty page");
  if (first.b.role !== "headline" && first.b.role !== "key_metric")
    return r("D3", 0, `Largest element is ${first.b.id} (${first.b.role})`, "Make the headline or key number the largest element");
  const ratio = second ? first.pt / second.pt : Infinity;
  const ties = sizes.filter((s) => s.pt === first.pt).length;
  if (ties > 1 || ratio < 1.25)
    return r("D3", 1, `${first.b.id} is largest but only ${ratio.toFixed(2)}× the next`, "Increase the gap: focal element ≥ 1.25× the next size");
  return r("D3", 2, `${first.b.id} dominates at ${ratio.toFixed(2)}× the next size`);
}

const LIST_EXEMPT = new Set(["comparison", "footer", "talking_points"]);
const DISPLAY = new Set(["headline", "key_metric", "cta"]);
export function whiteSpace(d: Draft): CriterionResult {
  const fails: string[] = [];
  const ws = d.render?.whitespaceRatio;
  if (ws != null && ws < 0.3) fails.push(`white space ${(ws * 100).toFixed(0)}% (< 30%)`);
  const points = d.blocks.filter((b) => b.role === "point").length;
  if (points > 3) fails.push(`${points} point blocks (> 3)`);
  for (const b of d.blocks) {
    const lines = b.text.split("\n").filter((l) => l.trim());
    if (!LIST_EXEMPT.has(b.role) && lines.length > 3) fails.push(`${b.id} lists ${lines.length} items`);
    if (DISPLAY.has(b.role)) continue; // large display type wraps by design; length is the judge's call
    const full = b.zone.endsWith("_full");
    const perLine = (full ? 95 : 45) * (10 / b.fontPt); // rough characters per rendered line
    const longest = Math.max(...lines.map((l) => Math.ceil(l.length / perLine)), 0);
    if (longest > 3) fails.push(`${b.id} has a paragraph of ~${longest} lines`);
  }
  const score: Score = fails.length === 0 ? 2 : fails.length === 1 ? 1 : 0;
  return r("D4", score, fails.length ? fails.join("; ") : "Chunked with room to breathe", "Fix: " + fails.join(", "));
}

export function readable(d: Draft): CriterionResult {
  const fails: string[] = [];
  for (const b of d.blocks) {
    const min = b.role === "footer" ? 7 : 9;
    if (b.fontPt < min) fails.push(`${b.id} at ${b.fontPt}pt (< ${min})`);
    if (b.color) {
      const c = contrast(b.color, b.background ?? d.pageBackground);
      const need = b.fontPt >= 18 ? 3 : 4.5; // WCAG AA, large text at 18pt+
      if (c != null && c < need) fails.push(`${b.id} contrast ${c.toFixed(1)}:1 (< ${need})`);
    }
  }
  const brand = d.brandColor?.toLowerCase();
  const colours = new Set(d.blocks.flatMap((b) => [b.color, b.background]).filter((c): c is string => !!c)
    .map((c) => c.toLowerCase()).filter((c) => c !== brand && c !== d.pageBackground.toLowerCase() && !isNeutral(c)));
  if (colours.size > 2) fails.push(`${colours.size} accent colours besides the brand colour (> 2)`);
  return r("D5", fails.length ? 0 : 2, fails.length ? fails.join("; ") : "Readable", "Fix: " + fails.join(", "));
}

/* ---------------- all of them ---------------- */

export function autoChecks(d: Draft, intake: Intake, lib: LibraryItem[]) {
  return {
    gates: [gateOnePage(d), gateNumbersSourced(d, lib), gateOneCta(d), gateNoInventions(d, lib), gateBuyer(d, intake)],
    scores: [quantified(d, lib), relevantProof(d, lib, intake), youOverWe(d), noFiller(d), fPattern(d), focalPoint(d), whiteSpace(d), readable(d)],
  };
}
