import { requeueRun } from "@/lib/db";
import { triggerStep } from "@/lib/runs";
import { getSession } from "@/lib/session";

/** Carries on with a failed or stalled run from its last saved step. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = getSession(req);
  if (!s.ok) return s.response;
  const { id } = await params;
  if (!(await requeueRun(id, s.user.id))) return Response.json({ error: "Nothing to retry on that run" }, { status: 409 });
  await triggerStep(id);
  return Response.json({ ok: true });
}
