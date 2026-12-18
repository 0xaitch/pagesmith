import { after } from "next/server";
import { createRun, getProfile, listRuns, upsertUser } from "@/lib/db";
import { Intake } from "@/lib/onepager/types";
import { retryKeyboard, startWork } from "@/lib/runs";
import { getSession } from "@/lib/session";
import { sendMessage } from "@/lib/telegram/bot";

/** The caller's latest runs and where each one is. */
export async function GET(req: Request) {
  const s = getSession(req);
  if (!s.ok) return s.response;
  return Response.json({ runs: await listRuns(s.user.id) });
}

/** Starts a one-pager for the buyer in the body, using the caller's saved offer and library. */
export async function POST(req: Request) {
  const s = getSession(req);
  if (!s.ok) return s.response;

  const parsed = Intake.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    const i = parsed.error.issues[0];
    return Response.json({ error: i ? `${i.path.join(".")}: ${i.message}` : "Invalid buyer details" }, { status: 400 });
  }
  const profile = await getProfile(s.user.id);
  if (!profile.offer) return Response.json({ error: "Fill in your offer first" }, { status: 400 });
  if (!profile.library.length) return Response.json({ error: "Add at least one item to your content library first" }, { status: 400 });

  await upsertUser(s.user);
  const id = await createRun(s.user.id, parsed.data, profile.offer, profile.library);
  const intake = parsed.data;

  after(async () => {
    try {
      const started = await startWork(id);
      await sendMessage(s.user.id, started === "started"
        ? `On it: a one-pager for the ${intake.buyerRole} at ${intake.buyerCompany}. It usually takes a few minutes; I'll send the PDF here.`
        : `Got it: a one-pager for the ${intake.buyerRole} at ${intake.buyerCompany}. It's busy right now, so it'll be picked up within the hour; I'll send the PDF here.`);
    } catch (e) {
      console.error(`run ${id} did not start:`, (e as Error).message);
      await sendMessage(s.user.id, "That one-pager didn't start.", retryKeyboard(id)).catch(() => {});
    }
  });
  return Response.json({ id }, { status: 201 });
}
