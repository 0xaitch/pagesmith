/**
 * Turns a draft into an A4 PDF, and measures it. Layout is worked out once (layoutDraft) and used
 * both to draw the page and to fill draft.render, so the review scores exactly what gets printed:
 *  - pageCount: how many pages the content needs (G1 fails above 1)
 *  - whitespaceRatio: how much of the first page has no text or filled box on it (D4 wants ≥ 30%)
 *
 * The page: the rows top, middle and bottom from the grid, stacked in that order. Within a row,
 * full-width blocks come first, then left and right side by side. The footer sits at the bottom,
 * and on a one-page layout the bottom row sits just above it.
 * Uses PDF's built-in Helvetica, which covers Western European text only.
 */
import PDFDocument from "pdfkit";
import type { Block, Draft } from "./types";

/* ---------------- page geometry (points: 1/72 inch) ---------------- */

export const PAGE = { width: 595.28, height: 841.89, margin: 42 } as const; // A4
const CONTENT_W = PAGE.width - 2 * PAGE.margin;
const CONTENT_H = PAGE.height - 2 * PAGE.margin;
const GAP = { column: 20, block: 12, row: 22, footer: 16 } as const;
const PAD = 10; // inside blocks that have their own background
const COL_W = (CONTENT_W - GAP.column) / 2;
const DEFAULT_INK = "#111111";

const BOLD_ROLES = new Set<Block["role"]>(["headline", "key_metric", "subhead", "cta"]);
const LIST_ROLES = new Set<Block["role"]>(["point", "talking_points", "objection", "comparison", "body"]);
const ROWS = ["top", "middle", "bottom"] as const;

type Doc = InstanceType<typeof PDFDocument>;

export interface Placement {
  block: Block;
  page: number; // 0-based
  x: number;
  y: number;
  width: number;
  height: number; // box height, including padding
  inkArea: number; // area covered by text, or the whole box if it has a background
}

export interface Layout {
  placements: Placement[];
  pageCount: number;
  whitespaceRatio: number; // of the first page's content area
}

/* ---------------- text ---------------- */

const fontFor = (b: Block) => (BOLD_ROLES.has(b.role) ? "Helvetica-Bold" : "Helvetica");
const lineGap = (b: Block) => b.fontPt * 0.22;

/** The text as drawn: multi-line list blocks get bullets. */
export function displayText(b: Block): string {
  const lines = b.text.split("\n").map((l) => l.trim()).filter(Boolean);
  return LIST_ROLES.has(b.role) && lines.length > 1 ? lines.map((l) => `•  ${l}`).join("\n") : lines.join("\n");
}

function measureBlock(doc: Doc, b: Block, width: number) {
  const pad = b.background ? PAD : 0;
  const inner = width - 2 * pad;
  const text = displayText(b);
  doc.font(fontFor(b)).fontSize(b.fontPt);
  const textH = doc.heightOfString(text, { width: inner, lineGap: lineGap(b) });
  const height = textH + 2 * pad;
  // Ink: the length of all the text times one line's height, capped at the text box.
  const lineH = b.fontPt * 1.15;
  const textInk = Math.min(doc.widthOfString(text.replace(/\n/g, " ")) * lineH, inner * textH);
  return { height, inkArea: b.background ? width * height : textInk };
}

/* ---------------- layout ---------------- */

/** Where every block goes, how many pages that takes, and how empty the first page is. */
export function layoutDraft(d: Draft, doc: Doc = new PDFDocument({ size: "A4", margin: 0 })): Layout {
  const placements: Placement[] = [];
  const footer = d.blocks.filter((b) => b.zone === "footer");
  const footerH = footer.reduce((h, b) => h + measureBlock(doc, b, CONTENT_W).height, 0) + (footer.length ? GAP.footer : 0);
  const bodyBottom = CONTENT_H - footerH; // the footer strip is kept free on every page

  let page = 0;
  let y = 0; // within the content area
  // A block that would cross the bottom moves to the top of the next page.
  const place = (b: Block, x: number, top: number, width: number) => {
    const m = measureBlock(doc, b, width);
    let p = page, py = top;
    if (py + m.height > bodyBottom && py > 0) { p += 1; py = 0; }
    placements.push({ block: b, page: p, x, y: py, width, height: m.height, inkArea: m.inkArea });
    return { page: p, bottom: py + m.height };
  };

  for (const row of ROWS) {
    const inRow = d.blocks.filter((b) => b.zone.startsWith(`${row}_`));
    if (!inRow.length) continue;
    if (y > 0) y += GAP.row;

    for (const b of inRow.filter((b) => b.zone.endsWith("_full"))) {
      const r = place(b, 0, y, CONTENT_W);
      page = r.page; y = r.bottom + GAP.block;
    }
    const cols = [inRow.filter((b) => b.zone.endsWith("_left")), inRow.filter((b) => b.zone.endsWith("_right"))];
    if (cols.some((c) => c.length)) {
      const startPage = page, startY = y;
      let endPage = page, endY = y;
      cols.forEach((col, i) => {
        page = startPage; y = startY;
        for (const b of col) {
          const r = place(b, i * (COL_W + GAP.column), y, COL_W);
          page = r.page; y = r.bottom + GAP.block;
        }
        if (page > endPage || (page === endPage && y > endY)) { endPage = page; endY = y; }
      });
      page = endPage; y = endY;
    }
    y -= GAP.block;
  }

  // On a one-page layout, the bottom row sits just above the footer, where the eye ends up,
  // rather than straight under the middle row with empty page below it.
  if (placements.every((p) => p.page === 0)) {
    const bottom = placements.filter((p) => p.block.zone.startsWith("bottom_"));
    const shift = bodyBottom - Math.max(0, ...bottom.map((p) => p.y + p.height));
    if (bottom.length && shift > 0) for (const p of bottom) p.y += shift;
  }

  let fy = CONTENT_H - footerH + GAP.footer;
  for (const b of footer) {
    const m = measureBlock(doc, b, CONTENT_W);
    placements.push({ block: b, page: 0, x: 0, y: fy, width: CONTENT_W, height: m.height, inkArea: m.inkArea });
    fy += m.height;
  }

  const pageCount = Math.max(1, ...placements.map((p) => p.page + 1));
  const ink = placements.filter((p) => p.page === 0).reduce((s, p) => s + p.inkArea, 0);
  const whitespaceRatio = Math.max(0, 1 - ink / (CONTENT_W * CONTENT_H));
  return { placements, pageCount, whitespaceRatio };
}

/** The draft with real measurements in draft.render, replacing any estimate. */
export function withMeasurements(d: Draft): Draft {
  const { pageCount, whitespaceRatio } = layoutDraft(d);
  return { ...d, render: { pageCount, whitespaceRatio: Math.round(whitespaceRatio * 1000) / 1000 } };
}

/* ---------------- drawing ---------------- */

export async function renderPdf(d: Draft, meta: { title?: string; author?: string } = {}): Promise<{ pdf: Buffer; layout: Layout }> {
  const doc = new PDFDocument({ size: "A4", margin: 0, bufferPages: true, info: { Title: meta.title ?? `One-pager for ${d.buyer.company}`, Author: meta.author ?? "Pagesmith" } });
  const chunks: Buffer[] = [];
  doc.on("data", (c: Buffer) => chunks.push(c));
  const done = new Promise<void>((resolve, reject) => { doc.on("end", resolve); doc.on("error", reject); });

  const layout = layoutDraft(d, doc);
  const paintBackground = () => {
    if (d.pageBackground.toLowerCase() !== "#ffffff") doc.rect(0, 0, PAGE.width, PAGE.height).fill(d.pageBackground);
  };
  paintBackground();
  for (let p = 1; p < layout.pageCount; p++) { doc.addPage({ size: "A4", margin: 0 }); paintBackground(); }

  for (const pl of layout.placements) {
    const b = pl.block;
    doc.switchToPage(pl.page);
    const x = PAGE.margin + pl.x, y = PAGE.margin + pl.y;
    if (b.background) doc.rect(x, y, pl.width, pl.height).fill(b.background);
    const pad = b.background ? PAD : 0;
    doc.font(fontFor(b)).fontSize(b.fontPt).fillColor(b.color ?? DEFAULT_INK)
      .text(displayText(b), x + pad, y + pad, { width: pl.width - 2 * pad, lineGap: lineGap(b), lineBreak: true });
  }

  doc.end();
  await done;
  return { pdf: Buffer.concat(chunks), layout };
}
