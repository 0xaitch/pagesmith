import { describe, expect, it } from "vitest";
import type { LLMClient } from "@/lib/ai/client";
import { autoChecks, claimNumbers, contrast, gateNoInventions, gateNumbersSourced, noFiller, readable, youOverWe } from "./checks";
import { JUDGE_SYSTEM, JUDGED_IDS, judgePrompt, skimText } from "./judge";
import { reviewOnePager } from "./review";
import { CRITERIA, decide, total } from "./rubric";
import { Draft, Intake, LibraryItem } from "./types";

const intake = Intake.parse({
  buyerCompany: "Northwind Bank", buyerRole: "CFO", industry: "Fintech", size: "200-500",
  job: "executive_brief", pain: "Audit prep takes six weeks every quarter",
  objection: "Too expensive", trigger: "SOC 2 renewal in March",
});

const lib: LibraryItem[] = [
  { id: "m1", kind: "metric", text: "Audit prep cut from 6 weeks to 5 days", source: "Contoso case study 2025" },
  { id: "m2", kind: "metric", text: "Average 38% lower compliance cost in year one", source: "Customer survey 2026, n=41" },
  { id: "c1", kind: "case_study", text: "Contoso Pay passed SOC 2 Type II on the first attempt", customer: "Contoso Pay", industry: "Fintech", size: "200-500", source: "contoso.example/case" },
  { id: "q1", kind: "quote", text: "We stopped dreading audit season", customer: "Contoso Pay", industry: "Fintech", source: "Contoso CFO, recorded call" },
].map((i) => LibraryItem.parse(i));

const good = (): Draft => Draft.parse({
  job: "executive_brief",
  buyer: { company: "Northwind Bank", role: "CFO", industry: "Fintech" },
  pageBackground: "#ffffff", brandColor: "#1d4ed8",
  render: { pageCount: 1, whitespaceRatio: 0.38 },
  blocks: [
    { id: "h", role: "headline", zone: "top_left", fontPt: 30, text: "Northwind Bank: cut audit prep from 6 weeks to 5 days" },
    { id: "k", role: "key_metric", zone: "top_right", fontPt: 22, text: "38% lower compliance cost in year one", libraryRefs: ["m2"], color: "#1d4ed8" },
    { id: "p1", role: "point", zone: "middle_left", fontPt: 11, text: "Your team gets evidence collected automatically, not by hand", libraryRefs: ["m1"] },
    { id: "p2", role: "point", zone: "middle_right", fontPt: 11, text: "Your auditors see one shared record of every control" },
    { id: "pr", role: "proof", zone: "middle_full", fontPt: 11, text: "Contoso Pay passed SOC 2 Type II first time. \"We stopped dreading audit season\"", libraryRefs: ["c1", "q1"] },
    { id: "w", role: "why_now", zone: "bottom_left", fontPt: 11, text: "Your SOC 2 renewal is in March; starting now means your team skips one manual cycle" },
    { id: "cta", role: "cta", zone: "bottom_right", fontPt: 14, text: "30-min scoping with your controller, week of Jan 12", color: "#ffffff", background: "#1d4ed8" },
    { id: "f", role: "footer", zone: "footer", fontPt: 8, text: "SOC 2 · ISO 27001 · 24/7 support" },
  ],
});

describe("auto checks", () => {
  it("a good draft passes every gate and every auto criterion", () => {
    const { gates, scores } = autoChecks(good(), intake, lib);
    expect(gates.filter((g) => !g.pass)).toEqual([]);
    expect(scores.filter((s) => s.score < 2)).toEqual([]);
  });

  it("extracts claim numbers but skips standards, small counts and years", () => {
    expect(claimNumbers("Cut 38% of cost, $1,200 saved, 3 steps, since 2019, SOC 2 and ISO 27001")).toEqual(["38", "1200"]);
  });

  it("G2 fails a number the library doesn't have", () => {
    const d = good();
    d.blocks[1].text = "73% lower compliance cost";
    const g = gateNumbersSourced(d, lib);
    expect(g.pass).toBe(false);
    expect(g.reason).toContain("73");
  });

  it("G4 fails an invented quote and an uncited proof block", () => {
    const d = good();
    d.blocks[4].text = "\"Best vendor we have ever worked with\"";
    d.blocks[4].libraryRefs = [];
    const g = gateNoInventions(d, lib);
    expect(g.pass).toBe(false);
    expect(g.reason).toMatch(/cites no library item/);
    expect(g.reason).toMatch(/quotes text not in the library/);
  });

  it("G5 fails when the page is for the wrong buyer", () => {
    const d = good();
    d.buyer.company = "Fabrikam";
    expect(autoChecks(d, intake, lib).gates.find((g) => g.id === "G5")!.pass).toBe(false);
  });

  it("C2 and C3 catch seller-centred, padded copy", () => {
    const d = good();
    d.blocks[2].text = "We offer a world-class, seamless, cutting-edge, robust platform. Our team and our tools are leading.";
    d.blocks[3].text = "We do it end-to-end.";
    expect(youOverWe(d).score).toBe(0);
    expect(noFiller(d).score).toBe(0);
  });

  it("D5 catches low contrast and small type", () => {
    expect(contrast("#000000", "#ffffff")).toBeCloseTo(21, 0);
    const d = good();
    d.blocks[2].color = "#bbbbbb";
    d.blocks[3].fontPt = 7;
    const s = readable(d);
    expect(s.score).toBe(0);
    expect(s.reason).toMatch(/contrast/);
    expect(s.reason).toMatch(/7pt/);
  });

  it("D2/D3 penalise a buried CTA and a headline that doesn't dominate", () => {
    const d = good();
    d.blocks[6].zone = "top_right";
    d.blocks[1].fontPt = 30;
    const s = Object.fromEntries(autoChecks(d, intake, lib).scores.map((x) => [x.id, x.score]));
    expect(s.D2).toBe(1);
    expect(s.D3).toBe(1);
  });
});

describe("rubric", () => {
  it("weights add up to 100", () => {
    expect(CRITERIA.reduce((s, c) => s + c.weight, 0)).toBe(100);
  });

  it("decides by threshold, and any failed gate means regenerate", () => {
    const all = (score: 0 | 1 | 2) => CRITERIA.map((c) => ({ id: c.id, score, reason: "", source: "auto" as const }));
    expect(total(all(2))).toBe(100);
    expect(decide([], all(2)).decision).toBe("ship");
    expect(decide([], all(1)).decision).toBe("regenerate"); // 50
    const mostly = all(2).map((s) => (s.id === "A1" || s.id === "E1" ? { ...s, score: 0 as const } : s)); // 80 - but A1 + E1 = 20 lost
    expect(decide([], mostly)).toMatchObject({ total: 80, decision: "ship" });
    const revise = mostly.map((s) => (s.id === "B1" ? { ...s, score: 1 as const } : s)); // 76
    expect(decide([], revise)).toMatchObject({ total: 76, decision: "revise", reviseIds: ["A1", "B1", "E1"] });
    expect(decide([{ id: "G1", pass: false, reason: "" }], all(2)).decision).toBe("regenerate");
  });
});

describe("judge", () => {
  it("the blind skim sees only the top zone and the CTA", () => {
    const t = skimText(good());
    expect(t).toContain("cut audit prep");
    expect(t).toContain("week of Jan 12");
    expect(t).not.toContain("Contoso");
  });

  it("the prompt names every judged criterion and carries the intake", () => {
    for (const id of JUDGED_IDS) expect(JUDGE_SYSTEM).toContain(`${id}. `);
    expect(JUDGED_IDS).not.toContain("C2");
    const p = judgePrompt(good(), intake, { offer: "o", audience: "a", nextStep: "n" });
    expect(p).toContain("CFO at Northwind Bank");
    expect(p).toContain("Too expensive");
  });
});

describe("review", () => {
  const fakeLLM = (score: number): LLMClient & { calls: number } => {
    const llm = {
      calls: 0,
      async generateObject<T>({ system }: { system: string }): Promise<T> {
        llm.calls++;
        if (system.startsWith("You are a busy")) return { offer: "faster audits", audience: "CFO", nextStep: "scoping call" } as T;
        return {
          g3: { pass: true, reason: "one ask" },
          scores: JUDGED_IDS.filter((id) => id !== "E1").map((id) => ({ id, evidence: "x", score, reason: "r", fix: "f" })),
        } as T;
      },
      async generateText() { return ""; },
    };
    return llm;
  };

  it("skips the judge when an auto gate fails", async () => {
    const llm = fakeLLM(2);
    const d = good();
    d.render = { pageCount: 2 };
    const r = await reviewOnePager(d, intake, lib, llm);
    expect(r.decision).toBe("regenerate");
    expect(llm.calls).toBe(0);
  });

  it("merges judge and auto scores; a missing judge score counts as 0", async () => {
    const r = await reviewOnePager(good(), intake, lib, fakeLLM(2));
    expect(r.scores.find((s) => s.id === "E1")!.score).toBe(0);
    expect(r.scores.find((s) => s.id === "B3")!.source).toBe("both");
    expect(r).toMatchObject({ total: 90, decision: "ship" });
  });

  it("hybrid criteria keep the lower score", async () => {
    const r = await reviewOnePager(good(), intake, lib, fakeLLM(1));
    expect(r.scores.find((s) => s.id === "D3")!.score).toBe(1); // auto 2, judge 1
    expect(r.decision).toBe("regenerate");
  });
});
