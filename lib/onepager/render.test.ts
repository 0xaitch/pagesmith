import { describe, expect, it } from "vitest";
import type { LLMClient } from "@/lib/ai/client";
import { autoChecks } from "./checks";
import { generated, intake, library, offer } from "./fixtures";
import { toDraft } from "./generate";
import { displayText, layoutDraft, PAGE, renderPdf, withMeasurements } from "./render";
import { reviewOnePager } from "./review";
import type { Draft } from "./types";

const good = () => toDraft(generated(), intake, offer);

/** A draft with far too much text for one page. */
function overflowing(): Draft {
  const d = good();
  const para = "Your finance team spends weeks gathering screenshots, exports and sign-offs for every control. ".repeat(12);
  d.blocks.push(
    { id: "b1", role: "body", zone: "middle_full", fontPt: 11, text: para, libraryRefs: [] },
    { id: "b2", role: "body", zone: "middle_full", fontPt: 11, text: para, libraryRefs: [] },
    { id: "b3", role: "body", zone: "bottom_full", fontPt: 11, text: para, libraryRefs: [] },
  );
  return d;
}

describe("layout", () => {
  it("fits the sample on one page with room to breathe", () => {
    const l = layoutDraft(good());
    expect(l.pageCount).toBe(1);
    expect(l.whitespaceRatio).toBeGreaterThan(0.3);
    expect(l.whitespaceRatio).toBeLessThan(0.95);
    expect(l.placements).toHaveLength(good().blocks.length);
  });

  it("puts rows in order, left and right side by side, the footer at the bottom", () => {
    const at = (id: string) => layoutDraft(good()).placements.find((p) => p.block.id === id)!;
    expect(at("h")).toMatchObject({ x: 0, y: 0 });
    expect(at("k").y).toBe(0);
    expect(at("k").x).toBeGreaterThan(at("h").x);
    expect(at("p1").y).toBe(at("p2").y);
    expect(at("p1").y).toBeGreaterThan(at("h").y + at("h").height);
    expect(at("pr").y).toBeLessThan(at("p1").y); // full width first within its row
    expect(at("cta").y).toBeGreaterThan(at("p1").y);
    const f = at("f");
    expect(f.y + f.height).toBeCloseTo(PAGE.height - 2 * PAGE.margin, 0);
    // the bottom row is anchored just above the footer, not left halfway down the page
    const cta = at("cta"), why = at("w");
    expect(Math.max(cta.y + cta.height, why.y + why.height)).toBeCloseTo(f.y - 16, 0);
  });

  it("spills too much text onto more pages, and G1 then fails on the measurement", () => {
    const d = withMeasurements(overflowing());
    expect(d.render!.pageCount).toBeGreaterThan(1);
    const g1 = autoChecks(d, intake, library).gates.find((g) => g.id === "G1")!;
    expect(g1.pass).toBe(false);
    expect(g1.reason).toMatch(/^Rendered to \d+ page/);
  });

  it("bullets multi-line lists, leaves single lines alone", () => {
    expect(displayText({ id: "a", role: "point", zone: "middle_left", fontPt: 11, text: "one\ntwo", libraryRefs: [] })).toBe("•  one\n•  two");
    expect(displayText({ id: "a", role: "headline", zone: "top_left", fontPt: 30, text: "Just a headline", libraryRefs: [] })).toBe("Just a headline");
  });
});

describe("PDF", () => {
  it("is a one-page A4 PDF for the sample", async () => {
    const { pdf, layout } = await renderPdf(good());
    expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
    expect(layout.pageCount).toBe(1);
    expect(pdf.toString("latin1")).toMatch(/\/Count 1\b/);
    expect(pdf.toString("latin1")).toContain("595.28 841.89");
  });

  it("has as many pages as the layout says", async () => {
    const { pdf, layout } = await renderPdf(overflowing());
    expect(pdf.toString("latin1")).toMatch(new RegExp(`/Count ${layout.pageCount}\\b`));
  });
});

describe("review uses the measurements", () => {
  const unusedModel: LLMClient = {
    async generateObject() { throw new Error("the judge should not be called"); },
    async generateText() { return ""; },
  };

  it("measures an unmeasured draft, and a draft that overflows fails before the judge", async () => {
    const r = await reviewOnePager(overflowing(), intake, library, unusedModel);
    expect(r.gates.find((g) => g.id === "G1")).toMatchObject({ pass: false });
    expect(r.decision).toBe("regenerate");
  });
});
