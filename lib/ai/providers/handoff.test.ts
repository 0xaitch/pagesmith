import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { generated, intake, library, offer } from "@/lib/onepager/fixtures";
import { JUDGED_IDS } from "@/lib/onepager/judge";
import { advance, startState, type RunState } from "@/lib/onepager/pipeline";
import { fireTask, startWork } from "@/lib/runs";
import { clearHandoff, handoffLLM, kindOf, NeedAnswer } from "./handoff";

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "pagesmith-handoff-")); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

/** Runs a step that must stop for an answer, and returns what it asked for. */
async function asks(s: RunState, llm = handoffLLM(dir)): Promise<NeedAnswer> {
  try { await advance(s, { offer, intake, library, llm }); } catch (e) { if (e instanceof NeedAnswer) return e; throw e; }
  throw new Error("expected the step to ask for an answer");
}

/** What a worker would write for each kind of request. */
function answerFor(kind: string): unknown {
  if (kind === "skim") return { offer: "faster audits", audience: "CFO", nextStep: "scoping call" };
  if (kind === "judge") return { g3: { pass: true, reason: "one ask" }, scores: JUDGED_IDS.map((id) => ({ id, evidence: "x", score: 2, reason: "fine", fix: "" })) };
  return generated();
}

describe("handoff model", () => {
  it("runs the whole pipeline through request and answer files", async () => {
    const llm = handoffLLM(dir);
    let s: RunState = startState();
    const asked: string[] = [];
    for (let i = 0; i < 20 && s.next !== "done"; i++) {
      try {
        s = JSON.parse(JSON.stringify(await advance(s, { offer, intake, library, llm })));
        clearHandoff(dir);
      } catch (e) {
        if (!(e instanceof NeedAnswer)) throw e;
        asked.push(e.kind);
        expect(readFileSync(e.requestPath, "utf8")).toContain("# Answer");
        writeFileSync(e.answerPath, JSON.stringify(answerFor(e.kind)));
      }
    }
    expect(asked).toEqual(["generate", "skim", "judge"]);
    expect(s.result?.status).toBe("ship");
  });

  it("asks again, saying why, when the answer doesn't fit", async () => {
    const first = await asks(startState());
    writeFileSync(first.answerPath, JSON.stringify({ blocks: "nope" }));
    const second = await asks(startState());
    expect(second.problem).toContain("blocks");
  });

  it("never applies an answer to a different request", async () => {
    const first = await asks(startState());
    writeFileSync(first.answerPath, JSON.stringify(generated()));
    const e = await asks({ ...startState(), avoid: ["G2: something else"] });
    expect(e.problem).toBeUndefined();
  });

  it("tells the pipeline's calls apart", () => {
    expect(kindOf("You are a busy executive glancing")).toBe("skim");
    expect(kindOf("You review B2B sales one-pagers before")).toBe("judge");
    expect(kindOf("You write B2B sales one-pagers... You are now revising")).toBe("revise");
    expect(kindOf("You write B2B sales one-pagers for one")).toBe("generate");
  });
});

describe("starting work", () => {
  const fire = (status: number) => vi.fn(async () => new Response(JSON.stringify(status === 200 ? { type: "routine_fire" } : { type: "error", error: { message: "nope" } }), { status }));

  it("fires the Claude Code task with its token", async () => {
    vi.stubEnv("CLAUDE_TASK_FIRE_URL", "https://api.anthropic.com/v1/claude_code/routines/trig_1/fire");
    vi.stubEnv("CLAUDE_TASK_TOKEN", "tok");
    const f = fire(200);
    vi.stubGlobal("fetch", f);
    expect(await startWork("00000000-0000-0000-0000-000000000000")).toBe("started");
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain("/trig_1/fire");
    expect((init.headers as Record<string, string>).authorization).toBe("Bearer tok");
    expect((init.headers as Record<string, string>)["anthropic-version"]).toBeTruthy();
  });

  it("leaves it to the hourly run when the fire limit is used up, and reports other errors", async () => {
    vi.stubEnv("CLAUDE_TASK_FIRE_URL", "https://x/fire");
    vi.stubEnv("CLAUDE_TASK_TOKEN", "tok");
    vi.stubGlobal("fetch", fire(429));
    expect(await fireTask()).toBe("later");
    vi.stubGlobal("fetch", fire(401));
    await expect(fireTask()).rejects.toThrow("401: nope");
  });
});
