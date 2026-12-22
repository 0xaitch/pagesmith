/**
 * Website sessions. After "Log in with Telegram" is checked, the browser gets a cookie holding the
 * user's Telegram id and name, signed with SESSION_SECRET so it can't be edited. The mini app
 * doesn't use it: Telegram signs every mini app request itself.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import type { TelegramUser } from "@/lib/telegram/auth";

export const COOKIE = "ps_session";
const MAX_AGE = 30 * 24 * 3600;

function secret(): string {
  const s = process.env.SESSION_SECRET;
  if (!s) throw new Error("SESSION_SECRET is not set");
  return s;
}

const sign = (payload: string) => createHmac("sha256", secret()).update(payload).digest("base64url");

export function makeSessionCookie(u: TelegramUser, now = Date.now()): string {
  const payload = Buffer.from(JSON.stringify({ id: u.id, n: u.first_name, u: u.username, exp: Math.floor(now / 1000) + MAX_AGE })).toString("base64url");
  return `${COOKIE}=${payload}.${sign(payload)}; Path=/; Max-Age=${MAX_AGE}; HttpOnly; Secure; SameSite=Lax`;
}

export const clearSessionCookie = () => `${COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`;

/** The user in the request's session cookie, if it's there, untampered and unexpired. */
export function readSession(req: Request, now = Date.now()): TelegramUser | null {
  if (!process.env.SESSION_SECRET) return null;
  const raw = (req.headers.get("cookie") ?? "").split(/;\s*/).find((c) => c.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1);
  if (!raw) return null;
  const [payload, mac] = raw.split(".");
  if (!payload || !mac) return null;
  const expected = Buffer.from(sign(payload));
  const given = Buffer.from(mac);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  try {
    const p = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { id: number; n: string; u?: string; exp: number };
    if (!Number.isInteger(p.id) || p.exp < now / 1000) return null;
    return { id: p.id, first_name: p.n, username: p.u };
  } catch {
    return null;
  }
}
