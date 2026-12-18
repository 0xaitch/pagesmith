/** Sample inputs for tests: a fictional buyer, seller and content library. */
import type { GeneratedDraft } from "./generate";
import { Intake, LibraryItem, Offer } from "./types";

export const intake = Intake.parse({
  buyerCompany: "Northwind Bank", buyerRole: "CFO", industry: "Fintech", size: "200-500",
  job: "executive_brief", pain: "Audit prep takes six weeks every quarter",
  objection: "Too expensive", trigger: "SOC 2 renewal in March",
  nextStep: "30-min scoping call with your controller, week of Jan 12",
});

export const offer = Offer.parse({
  seller: "Acme Compliance", product: "Acme Evidence",
  summary: "Collects audit evidence automatically from the tools a company already uses.",
  brandColor: "#1d4ed8",
});

export const library: LibraryItem[] = [
  { id: "m1", kind: "metric", text: "Audit prep cut from 6 weeks to 5 days", source: "Contoso case study 2025" },
  { id: "m2", kind: "metric", text: "Average 38% lower compliance cost in year one", source: "Customer survey 2026, n=41" },
  { id: "c1", kind: "case_study", text: "Contoso Pay passed SOC 2 Type II on the first attempt", customer: "Contoso Pay", industry: "Fintech", size: "200-500", source: "contoso.example/case" },
  { id: "q1", kind: "quote", text: "We stopped dreading audit season", customer: "Contoso Pay", industry: "Fintech", source: "Contoso CFO, recorded call" },
].map((i) => LibraryItem.parse(i));

/** A draft as the model would return it, which passes every code check. */
export const generated = (): GeneratedDraft => ({
  pageBackground: "#ffffff",
  blocks: [
    { id: "h", role: "headline", zone: "top_left", fontPt: 30, text: "Northwind Bank: cut audit prep from 6 weeks to 5 days", color: null, background: null, libraryRefs: ["m1"] },
    { id: "k", role: "key_metric", zone: "top_right", fontPt: 22, text: "38% lower compliance cost in year one", color: "#1d4ed8", background: null, libraryRefs: ["m2"] },
    { id: "p1", role: "point", zone: "middle_left", fontPt: 11, text: "Your team gets evidence collected automatically, not by hand", color: null, background: null, libraryRefs: ["m1"] },
    { id: "p2", role: "point", zone: "middle_right", fontPt: 11, text: "Your auditors see one shared record of every control", color: null, background: null, libraryRefs: [] },
    { id: "pr", role: "proof", zone: "middle_full", fontPt: 11, text: "Contoso Pay passed SOC 2 Type II first time. \"We stopped dreading audit season\"", color: null, background: null, libraryRefs: ["c1", "q1"] },
    { id: "w", role: "why_now", zone: "bottom_left", fontPt: 11, text: "Your SOC 2 renewal is in March; starting now means your team skips one manual cycle", color: null, background: null, libraryRefs: [] },
    { id: "cta", role: "cta", zone: "bottom_right", fontPt: 14, text: "30-min scoping call with your controller, week of Jan 12", color: "#ffffff", background: "#1d4ed8", libraryRefs: [] },
    { id: "f", role: "footer", zone: "footer", fontPt: 8, text: "SOC 2 · ISO 27001 · 24/7 support", color: null, background: null, libraryRefs: [] },
  ],
});
