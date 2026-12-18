/**
 * Claude behind the project's LLMClient interface.
 *  - Structured output: replies are constrained to the caller's zod schema and parsed by the SDK.
 *  - Thinking: Claude Opus 5.5 always thinks (it can't be turned off); depth is set by `effort`.
 *    Thinking counts against max_tokens, so callers' limits must leave room for it.
 *  - Refusals: server-side fallbacks are on, so a declined request is retried on a fallback model
 *    inside the same call. A refusal that survives the whole chain is raised as an error.
 * Credentials come from the environment: ANTHROPIC_API_KEY, or a profile from `ant auth login`.
 */
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import type { LLMClient } from "../client";

export const DEFAULT_MODEL = "claude-opus-5-5";
type Effort = "low" | "medium" | "high" | "xhigh" | "max";

export class ModelStopError extends Error {
  constructor(public readonly stopReason: string, detail: string) {
    super(detail);
    this.name = "ModelStopError";
  }
}

/** Throws when a reply can't be used: refused by every model in the chain, or cut off. */
function assertComplete(msg: { stop_reason: string | null; stop_details?: { category?: string | null; explanation?: string | null } | null }) {
  if (msg.stop_reason === "refusal") {
    const d = msg.stop_details;
    throw new ModelStopError("refusal", `Claude declined the request${d?.category ? ` (${d.category})` : ""}${d?.explanation ? `: ${d.explanation}` : ""}`);
  }
  if (msg.stop_reason === "max_tokens")
    throw new ModelStopError("max_tokens", "Claude's reply was cut off at the token limit; raise maxTokens for this call");
}

export function anthropicLLM(opts: { client?: Anthropic; model?: string; effort?: Effort } = {}): LLMClient {
  const client = opts.client ?? new Anthropic();
  const model = opts.model ?? process.env.ANTHROPIC_MODEL ?? DEFAULT_MODEL;
  const effort: Effort = opts.effort ?? "high";
  const common = {
    model,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default" as const,
  };

  return {
    async generateObject({ system, prompt, schema, maxTokens }) {
      const msg = await client.beta.messages.parse({
        ...common,
        max_tokens: maxTokens ?? 16000,
        system,
        messages: [{ role: "user", content: prompt }],
        output_config: { effort, format: betaZodOutputFormat(schema) },
      });
      assertComplete(msg);
      if (msg.parsed_output == null) throw new ModelStopError(msg.stop_reason ?? "unknown", "Claude's reply did not match the expected shape");
      return msg.parsed_output;
    },

    async generateText({ system, prompt, maxTokens }) {
      const msg = await client.beta.messages.create({
        ...common,
        max_tokens: maxTokens ?? 16000,
        system,
        messages: [{ role: "user", content: prompt }],
        output_config: { effort },
      });
      assertComplete(msg);
      return msg.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
    },
  };
}
