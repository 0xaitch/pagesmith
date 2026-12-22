import { clearSessionCookie } from "@/lib/web-session";

export async function POST() {
  return Response.json({ ok: true }, { headers: { "set-cookie": clearSessionCookie() } });
}
