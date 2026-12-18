import { after } from "next/server";
import { isStepRequest, runOneStep } from "@/lib/runs";

/** One model call plus saving; the step itself gives up at 270 s (STEP_TIMEOUT_MS). */
export const maxDuration = 300;

/**
 * Internal: does the next step of a run. Answers straight away so the caller isn't held up,
 * then does the work after the response. Only callable with STEP_SECRET.
 */
export async function POST(req: Request) {
  if (!isStepRequest(req)) return Response.json({ error: "Not allowed" }, { status: 403 });
  const body = (await req.json().catch(() => null)) as { runId?: unknown } | null;
  const runId = typeof body?.runId === "string" ? body.runId : null;
  if (!runId || !/^[0-9a-f-]{36}$/i.test(runId)) return Response.json({ error: "runId required" }, { status: 400 });

  after(() => runOneStep(runId));
  return Response.json({ accepted: true }, { status: 202 });
}
