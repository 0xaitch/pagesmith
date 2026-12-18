import { z } from "zod";
import { getProfile, saveProfile, upsertUser } from "@/lib/db";
import { LibraryItem, Offer } from "@/lib/onepager/types";
import { getSession } from "@/lib/session";

/** The caller's saved offer and content library. */
export async function GET(req: Request) {
  const s = getSession(req);
  if (!s.ok) return s.response;
  await upsertUser(s.user);
  return Response.json({ user: { id: s.user.id, firstName: s.user.first_name }, ...(await getProfile(s.user.id)) });
}

const ProfileBody = z.object({
  offer: Offer,
  library: z.array(LibraryItem).max(200),
}).refine((p) => new Set(p.library.map((i) => i.id)).size === p.library.length, { message: "Library item ids must be unique" });

export async function PUT(req: Request) {
  const s = getSession(req);
  if (!s.ok) return s.response;
  const parsed = ProfileBody.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: parsed.error.issues[0]?.message ?? "Invalid profile" }, { status: 400 });
  await upsertUser(s.user);
  await saveProfile(s.user.id, parsed.data);
  return Response.json({ ok: true });
}
