/**
 * Who is calling the app's API. The mini app sends Telegram's signed login data with every
 * request (`Authorization: tma <initData>`); it is checked here, then the allowlist.
 */
import { isAllowed, verifyInitData, type TelegramUser } from "@/lib/telegram/auth";

export type Session = { ok: true; user: TelegramUser } | { ok: false; response: Response };

const deny = (status: number, error: string): Session => ({ ok: false, response: Response.json({ error }, { status }) });

export function getSession(req: Request): Session {
  // Local development only: there is no Telegram login outside Telegram, so `next dev` can stand
  // in as one allowlisted user. Ignored in any production build.
  if (process.env.NODE_ENV === "development" && process.env.DEV_TELEGRAM_ID && !req.headers.get("authorization")) {
    const id = Number(process.env.DEV_TELEGRAM_ID);
    if (isAllowed(id)) return { ok: true, user: { id, first_name: "Dev" } };
  }

  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) return deny(500, "The server is missing its bot token");

  const auth = req.headers.get("authorization") ?? "";
  if (!auth.startsWith("tma ")) return deny(401, "Open Pagesmith from the Telegram bot");
  const check = verifyInitData(auth.slice(4), token);
  if (!check.ok) return deny(401, check.reason);
  if (!isAllowed(check.user.id)) return deny(403, "Pagesmith isn't open to this Telegram account yet");
  return { ok: true, user: check.user };
}
