import { upsertUser } from "@/lib/db";
import { isAllowed, verifyLoginWidget } from "@/lib/telegram/auth";
import { makeSessionCookie } from "@/lib/web-session";

/** Checks the "Log in with Telegram" widget's signed data and starts a website session. */
export async function POST(req: Request) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token || !process.env.SESSION_SECRET) return Response.json({ error: "Website login isn't set up yet" }, { status: 500 });
  const data = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!data) return Response.json({ error: "No login data" }, { status: 400 });

  const check = verifyLoginWidget(data, token);
  if (!check.ok) return Response.json({ error: check.reason }, { status: 401 });
  if (!isAllowed(check.user.id)) return Response.json({ error: "Pagesmith isn't open to this Telegram account yet" }, { status: 403 });

  await upsertUser(check.user);
  return Response.json({ ok: true }, { headers: { "set-cookie": makeSessionCookie(check.user) } });
}
