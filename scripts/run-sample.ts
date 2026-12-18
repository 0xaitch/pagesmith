/**
 * A real run: makes one one-pager from the sample inputs in lib/onepager/fixtures.ts with Claude,
 * printing each step as it's reviewed, then the final page and its score. The final page is saved
 * to runs/ as a PDF, and the full result (every draft and review) beside it as JSON.
 *
 * Costs real money: 3 model calls if the first draft ships, up to 18 in the worst case.
 *
 *   ant auth login   # or set ANTHROPIC_API_KEY
 *   npm run sample
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import Anthropic from "@anthropic-ai/sdk";
import { anthropicLLM, DEFAULT_MODEL, ModelStopError } from "@/lib/ai/providers/anthropic";
import { intake, library, offer } from "@/lib/onepager/fixtures";
import { makeOnePager, type Step } from "@/lib/onepager/pipeline";
import { renderPdf } from "@/lib/onepager/render";
import { CRITERIA } from "@/lib/onepager/rubric";
import type { Draft } from "@/lib/onepager/types";

const ZONE_ORDER = ["top_left", "top_full", "top_right", "middle_left", "middle_full", "middle_right", "bottom_left", "bottom_full", "bottom_right", "footer"];
const name = (id: string) => CRITERIA.find((c) => c.id === id)?.name ?? id;

function printStep(s: Step) {
  const r = s.review;
  console.log(`\nAttempt ${s.attempt}, ${s.kind === "generate" ? "new draft" : "revision"}: ${r.total}/100 -> ${r.decision}`);
  for (const g of r.gates.filter((g) => !g.pass)) console.log(`  gate ${g.id} failed: ${g.reason}`);
  for (const c of r.scores.filter((c) => c.score < 2)) console.log(`  ${c.id} ${name(c.id)}: ${c.score}/2${c.fix ? `. Fix: ${c.fix}` : ""}`);
}

function printPage(d: Draft) {
  const blocks = [...d.blocks].sort((a, b) => ZONE_ORDER.indexOf(a.zone) - ZONE_ORDER.indexOf(b.zone));
  for (const b of blocks) {
    const refs = b.libraryRefs.length ? `  [cites ${b.libraryRefs.join(", ")}]` : "";
    console.log(`\n${b.zone} · ${b.role} · ${b.fontPt}pt${refs}`);
    console.log(b.text.split("\n").map((l) => `  ${l}`).join("\n"));
  }
}

function stamp() {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

async function main() {
  const model = process.env.ANTHROPIC_MODEL ?? DEFAULT_MODEL;
  console.log(`Making a one-pager for the ${intake.buyerRole} at ${intake.buyerCompany} with ${model}.`);
  console.log("Each draft takes three model calls (write, skim, judge) and can take a minute or two.");

  const started = Date.now();
  const result = await makeOnePager({ offer, intake, library, llm: anthropicLLM(), onStep: printStep });
  const secs = Math.round((Date.now() - started) / 1000);

  console.log(`\n${"=".repeat(60)}`);
  console.log(result.status === "ship"
    ? `Shipped at ${result.review.total}/100 after ${result.steps.length} draft(s), ${secs}s.`
    : `Nothing reached 80. Best draft: ${result.review.total}/100 after ${result.steps.length} drafts, ${secs}s.`);
  printPage(result.draft);

  const dir = path.join(process.cwd(), "runs");
  mkdirSync(dir, { recursive: true });
  const base = path.join(dir, `sample_${stamp()}`);
  writeFileSync(`${base}.json`, JSON.stringify({ model, offer, intake, library, ...result }, null, 2));
  const { pdf, layout } = await renderPdf(result.draft, { author: offer.seller });
  writeFileSync(`${base}.pdf`, pdf);
  console.log(`\nThe page (${layout.pageCount} page${layout.pageCount > 1 ? "s" : ""}, ${Math.round(layout.whitespaceRatio * 100)}% white space): ${base}.pdf`);
  console.log(`Every draft and review: ${base}.json`);
}

main().catch((err) => {
  if (err instanceof Anthropic.AuthenticationError) {
    console.error("Claude rejected the credentials. Run `ant auth login`, or set ANTHROPIC_API_KEY to a valid key.");
  } else if (err instanceof Anthropic.PermissionDeniedError) {
    console.error(`This account can't use the model: ${err.message}`);
  } else if (err instanceof Anthropic.RateLimitError) {
    console.error("Rate limited by the API. Wait a minute and try again.");
  } else if (err instanceof Anthropic.APIConnectionError) {
    console.error(`Couldn't reach the API: ${err.message}`);
  } else if (err instanceof Anthropic.APIError) {
    console.error(`API error ${err.status}: ${err.message}`);
  } else if (err instanceof ModelStopError) {
    console.error(`Claude stopped (${err.stopReason}): ${err.message}`);
  } else if (err instanceof Error && /auth|api key|credential/i.test(err.message)) {
    console.error(`No credentials found. Run \`ant auth login\`, or set ANTHROPIC_API_KEY.\n(${err.message})`);
  } else {
    console.error(err);
  }
  process.exitCode = 1;
});
