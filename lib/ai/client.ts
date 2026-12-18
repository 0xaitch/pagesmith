import type { z } from "zod";
import { anthropicLLM } from "./providers/anthropic";

/**
 * Provider-agnostic LLM interface. Implement one adapter per provider
 * (Anthropic, OpenAI, local, ...) and select via AI_PROVIDER env var.
 */
export interface LLMClient {
  /** Structured output validated against a Zod schema. */
  generateObject<T>(args: {
    system: string;
    prompt: string;
    schema: z.ZodType<T>;
    maxTokens?: number;
  }): Promise<T>;
  generateText(args: { system: string; prompt: string; maxTokens?: number }): Promise<string>;
}

/** The model named by AI_PROVIDER, or null when none is set (code checks still run without one). */
export function getLLM(): LLMClient | null {
  const provider = process.env.AI_PROVIDER;
  if (!provider) return null;
  if (provider === "anthropic") return anthropicLLM();
  throw new Error(`AI_PROVIDER "${provider}" has no adapter (available: anthropic)`);
}
