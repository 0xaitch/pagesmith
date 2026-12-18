import type Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { afterEach, describe, expect, it } from "vitest";
import { getLLM, type LLMClient } from "@/lib/ai/client";
import { anthropicLLM, DEFAULT_MODEL, ModelStopError } from "@/lib/ai/providers/anthropic";
import { generated, intake, library, offer } from "./fixtures";
import { GENERATE_SYSTEM, generatePrompt, toDraft } from "./generate";
import { JUDGED_IDS } from "./judge";
import { advance, makeOnePager, startState, stepLabel, type RunState } from "./pipeline";

/* A fake model: drafts come from a queue, judge scores from another. */
type Scores = Partial<Record<string, number>>;
function fakeModel(drafts: ReturnType<typeof generated>[], judgeRounds: Scores[]) {
  const calls: { kind: string; prompt: string }[] = [];
  const llm: LLMClient = {
    async generateObject<T>({ system, prompt }: { system: string; prompt: string }): Promise<T> {
      if (system.startsWith("You are a busy")) {
        calls.push({ kind: "skim", prompt });
        return { offer: "faster audits", audience: "CFO", nextStep: "scoping call" } as T;
      }
      if (system.startsWith("You review")) {
        calls.push({ kind: "judge", prompt });
        const round = judgeRounds.shift() ?? {};
        return {
          g3: { pass: true, reason: "one ask" },
          scores: JUDGED_IDS.map((id) => ({ id, evidence: "x", score: round[id] ?? 2, reason: `reason ${id}`, fix: `fix ${id}` })),
        } as T;
      }
      calls.push({ kind: system.includes("You are now revising") ? "revise" : "generate", prompt });
      const d = drafts.shift();
      if (!d) throw new Error("fake model ran out of drafts");
      return d as T;
    },
    async generateText() { return ""; },
  };
  return { llm, calls, kinds: () => calls.map((c) => c.kind) };
}

describe("generator instructions", () => {
  it("carry the rubric's rules, banned words and job shapes", () => {
    expect(GENERATE_SYSTEM).toContain("seamless");
    expect(GENERATE_SYSTEM).toContain("champion_kit: talking points");
    expect(GENERATE_SYSTEM).toContain("G2 Every number is sourced");
    expect(GENERATE_SYSTEM).toContain("E1 Specific call to action");
  });

  it("the prompt gives the offer, the reader, the library with ids, and what to avoid", () => {
    const p = generatePrompt(offer, intake, library, ["G2: Not in the library: 73 in k"]);
    expect(p).toContain("Acme Evidence");
    expect(p).toContain("CFO at Northwind Bank");
    expect(p).toContain("[m2] (metric) Average 38% lower");
    expect(p).toContain("[c1] (case_study, Contoso Pay, Fintech, 200-500)");
    expect(p).toContain("week of Jan 12");
    expect(p).toContain("- G2: Not in the library: 73 in k");
  });

  it("takes buyer details from the intake, not the model", () => {
    const d = toDraft(generated(), intake, offer);
    expect(d.buyer).toEqual({ company: "Northwind Bank", role: "CFO", industry: "Fintech" });
    expect(d.brandColor).toBe("#1d4ed8");
    expect(d.blocks[0].color).toBeUndefined();
  });
});

describe("making a one-pager", () => {
  it("ships a good first draft in 3 model calls", async () => {
    const m = fakeModel([generated()], [{}]);
    const r = await makeOnePager({ offer, intake, library, llm: m.llm });
    expect(r.status).toBe("ship");
    expect(r.review.total).toBe(100);
    expect(m.kinds()).toEqual(["generate", "skim", "judge"]);
  });

  it("revises only what fell short, then ships", async () => {
    const m = fakeModel([generated(), generated()], [{ A1: 0, E1: 0, B1: 1 }, {}]);
    const seen: string[] = [];
    const r = await makeOnePager({ offer, intake, library, llm: m.llm, onStep: (s) => seen.push(`${s.kind}:${s.review.decision}`) });
    expect(seen).toEqual(["generate:revise", "revise:ship"]);
    expect(r.status).toBe("ship");
    const revise = m.calls.find((c) => c.kind === "revise")!.prompt;
    expect(revise).toContain("scored 76/100");
    expect(revise).toContain("A1 Headline names the buyer's pain or outcome scored 0/2");
    expect(revise).toContain("Suggested fix: fix E1");
    expect(revise).not.toContain("C1 ");
  });

  it("starts over when a gate fails, without paying for a judge, and says why", async () => {
    const bad = generated();
    bad.blocks[1].text = "73% lower compliance cost";
    const m = fakeModel([bad, generated()], [{}]);
    const r = await makeOnePager({ offer, intake, library, llm: m.llm });
    expect(m.kinds()).toEqual(["generate", "generate", "skim", "judge"]);
    expect(m.calls[1].prompt).toContain("G2: Not in the library: 73 in k");
    expect(r.status).toBe("ship");
    expect(r.steps).toHaveLength(2);
  });

  it("returns the best draft when nothing ships", async () => {
    const low = { A1: 0, E1: 0, B1: 1 }; // 76: revise
    const m = fakeModel(Array.from({ length: 6 }, generated), [low, low, { ...low, B1: 0 }, low, low, low]);
    const r = await makeOnePager({ offer, intake, library, llm: m.llm });
    expect(r.status).toBe("best_effort");
    expect(r.steps).toHaveLength(6);
    expect(r.review.total).toBe(76);
  });
});

/* A fake Claude client: records what was sent and replies with a canned message. */
function fakeClaude(reply: Record<string, unknown>) {
  const sent: Record<string, unknown>[] = [];
  const respond = async (params: Record<string, unknown>) => { sent.push(params); return reply; };
  const client = { beta: { messages: { parse: respond, create: respond } } } as unknown as Anthropic;
  return { client, sent };
}

describe("Claude adapter", () => {
  const schemaArgs = { system: "s", prompt: "p", schema: z.object({ ok: z.boolean() }) };

  it("asks Opus 5.5 for structured output with fallbacks on and returns the parsed reply", async () => {
    const { client, sent } = fakeClaude({ stop_reason: "end_turn", parsed_output: { ok: true } });
    const out = await anthropicLLM({ client }).generateObject(schemaArgs);
    expect(out).toEqual({ ok: true });
    expect(sent[0]).toMatchObject({
      model: DEFAULT_MODEL, max_tokens: 16000, system: "s", fallbacks: "default",
      betas: ["server-side-fallback-2026-07-01"], output_config: { effort: "high" },
      messages: [{ role: "user", content: "p" }],
    });
    expect((sent[0].output_config as { format?: unknown }).format).toBeDefined();
    expect(sent[0]).not.toHaveProperty("thinking");
  });

  it("raises a refusal that survived the fallback chain", async () => {
    const { client } = fakeClaude({ stop_reason: "refusal", stop_details: { category: "cyber", explanation: "no" }, parsed_output: null });
    await expect(anthropicLLM({ client }).generateObject(schemaArgs)).rejects.toThrow(ModelStopError);
  });

  it("raises a reply cut off at the token limit, or one that doesn't parse", async () => {
    const cut = fakeClaude({ stop_reason: "max_tokens", parsed_output: null });
    await expect(anthropicLLM({ client: cut.client }).generateObject(schemaArgs)).rejects.toThrow(/token limit/);
    const junk = fakeClaude({ stop_reason: "end_turn", parsed_output: null });
    await expect(anthropicLLM({ client: junk.client }).generateObject(schemaArgs)).rejects.toThrow(/expected shape/);
  });

  it("joins text blocks for plain text replies", async () => {
    const { client } = fakeClaude({ stop_reason: "end_turn", content: [{ type: "thinking", thinking: "" }, { type: "text", text: "a" }, { type: "text", text: "b" }] });
    expect(await anthropicLLM({ client }).generateText({ system: "s", prompt: "p" })).toBe("ab");
  });
});

describe("picking a model", () => {
  const saved = { ...process.env };
  afterEach(() => { process.env = { ...saved }; });

  it("none without AI_PROVIDER, Claude with anthropic, an error otherwise", () => {
    delete process.env.AI_PROVIDER;
    expect(getLLM()).toBeNull();
    process.env.AI_PROVIDER = "anthropic";
    process.env.ANTHROPIC_API_KEY = "test-key-not-used";
    expect(getLLM()).not.toBeNull();
    process.env.AI_PROVIDER = "other";
    expect(() => getLLM()).toThrow(/no adapter/);
  });
});

describe("running one step at a time", () => {
  /** Runs a whole job one step per "request", saving the state as JSON in between. */
  async function stepThrough(llm: LLMClient, calls: { kind: string }[]) {
    let saved = JSON.stringify(startState());
    const perStep: number[] = [];
    const labels: string[] = [];
    for (let i = 0; i < 30; i++) {
      const s = JSON.parse(saved) as RunState;
      if (s.next === "done") return { state: s, perStep, labels };
      labels.push(stepLabel(s));
      const before = calls.length;
      saved = JSON.stringify(await advance(s, { offer, intake, library, llm }));
      perStep.push(calls.length - before);
    }
    throw new Error("never finished");
  }

  it("makes one model call per step and survives being saved between steps", async () => {
    const m = fakeModel([generated(), generated()], [{ A1: 0, E1: 0, B1: 1 }, {}]);
    const { state, perStep, labels } = await stepThrough(m.llm, m.calls);
    expect(perStep.every((n) => n === 1)).toBe(true);
    expect(m.kinds()).toEqual(["generate", "skim", "judge", "revise", "skim", "judge"]);
    expect(labels[0]).toBe("Writing the draft");
    expect(labels[3]).toBe("Revising (round 1)");
    expect(state.result?.status).toBe("ship");
    expect(state.steps.map((s) => s.kind)).toEqual(["generate", "revise"]);
  });

  it("gives the same result as running it all at once", async () => {
    const a = fakeModel([generated(), generated(), generated()], [{ A1: 0, E1: 0, B1: 1 }, { A1: 0, E1: 0 }, { A1: 0, E1: 0 }]);
    const b = fakeModel([generated(), generated(), generated()], [{ A1: 0, E1: 0, B1: 1 }, { A1: 0, E1: 0 }, { A1: 0, E1: 0 }]);
    const whole = await makeOnePager({ offer, intake, library, llm: a.llm });
    const { state } = await stepThrough(b.llm, b.calls);
    expect(state.result?.status).toBe(whole.status);
    expect(state.result?.review.total).toBe(whole.review.total);
    expect(b.kinds()).toEqual(a.kinds());
  });

  it("carries on from the saved state after a step fails", async () => {
    const m = fakeModel([generated()], [{}]);
    const broken: LLMClient = { ...m.llm, async generateObject() { throw new Error("network down"); } };
    let s = await advance(startState(), { offer, intake, library, llm: m.llm }); // generate
    s = await advance(s, { offer, intake, library, llm: m.llm }); // skim
    const saved = JSON.stringify(s);
    await expect(advance(s, { offer, intake, library, llm: broken })).rejects.toThrow("network down");
    const resumed = await advance(JSON.parse(saved), { offer, intake, library, llm: m.llm }); // judge, retried
    expect(resumed.next).toBe("done");
    expect(resumed.result?.status).toBe("ship");
    expect(m.kinds()).toEqual(["generate", "skim", "judge"]);
  });
});
