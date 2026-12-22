/**
 * Who is calling the app's API. Two ways in, both proven by Telegram:
 * - the mini app sends Telegram's signed login data with every request (`Authorization: tma …`);
 * - the website sends the session cookie set after "Log in with Telegram" (lib/web-session.ts).
 * Then the allowlist, unless Pagesmith is open to everyone (OPEN_ACCESS=true).
 */
import { isAllowed, verifyInitData, type TelegramUser } from "@/lib/telegram/auth";
import { readSession } from "@/lib/web-session";

export type Session = { ok: true; user: TelegramUser } | { ok: false; response: Response };

const deny = (status: number, error: string): Session => ({ ok: false, response: Response.json({ error }, { status }) });
const NOT_ALLOWED = "Pagesmith isn't open to this Telegram account yet";

export function getSession(req: Request): Session {
  // Local development only: there is no Telegram login outside Telegram, so `next dev` can stand
  // in as one allowlisted user. Ignored in any production build.
  if (process.env.NODE_ENV === "development" && process.env.DEV_TELEGRAM_ID && !req.headers.get("authorization")) {
    const id = Number(process.env.DEV_TELEGRAM_ID);
    if (isAllowed(id)) return { ok: true, user: { id, first_name: "Dev" } };
  }

  const auth = req.headers.get("authorization") ?? "";
  if (auth.startsWith("tma ")) {
    const token = process.env.TELEGRAM_BOT_TOKEN;
    if (!token) return deny(500, "The server is missing its bot token");
    const check = verifyInitData(auth.slice(4), token);
    if (!check.ok) return deny(401, check.reason);
    if (!isAllowed(check.user.id)) return deny(403, NOT_ALLOWED);
    return { ok: true, user: check.user };
  }

  const web = readSession(req);
  if (web) return isAllowed(web.id) ? { ok: true, user: web } : deny(403, NOT_ALLOWED);
  return deny(401, "Log in with Telegram to use Pagesmith");
}
