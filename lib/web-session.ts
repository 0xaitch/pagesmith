/**
 * Website sessions. To log in on the website, you message the bot; it sends a one-time link
 * (makeLoginLink) and opening it gives the browser a cookie holding your Telegram id and name.
 * Both are signed with SESSION_SECRET so they can't be forged or edited. The mini app doesn't use
 * either: Telegram signs every mini app request itself.
 */
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { TelegramUser } from "@/lib/telegram/auth";

export const COOKIE = "ps_session";
const MAX_AGE = 30 * 24 * 3600;

function secret(): string {
  const s = process.env.SESSION_SECRET;
  if (!s) throw new Error("SESSION_SECRET is not set");
  return s;
}

const sign = (payload: string, purpose = "session") => createHmac("sha256", secret()).update(`${purpose}:${payload}`).digest("base64url");

function verified(raw: string, purpose: string): Record<string, unknown> | null {
  const [payload, mac] = raw.split(".");
  if (!payload || !mac) return null;
  const expected = Buffer.from(sign(payload, purpose));
  const given = Buffer.from(mac);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  try { return JSON.parse(Buffer.from(payload, "base64url").toString("utf8")); } catch { return null; }
}

/** How long a login link from the bot works. */
export const LINK_MINUTES = 10;

/** A login token for the bot's "Log in to the website" button. `nonce` makes it single use. */
export function makeLoginLink(u: TelegramUser, now = Date.now()): string {
  const payload = Buffer.from(JSON.stringify({
    id: u.id, n: u.first_name, u: u.username, exp: Math.floor(now / 1000) + LINK_MINUTES * 60, nonce: randomBytes(12).toString("base64url"),
  })).toString("base64url");
  return `${payload}.${sign(payload, "login")}`;
}

export function readLoginLink(token: string, now = Date.now()): { user: TelegramUser; nonce: string } | "expired" | null {
  if (!process.env.SESSION_SECRET) return null;
  const p = verified(token, "login") as { id: number; n: string; u?: string; exp: number; nonce: string } | null;
  if (!p || !Number.isInteger(p.id) || typeof p.nonce !== "string") return null;
  if (p.exp < now / 1000) return "expired";
  return { user: { id: p.id, first_name: p.n, username: p.u }, nonce: p.nonce };
}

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
  const p = verified(raw, "session") as { id: number; n: string; u?: string; exp: number } | null;
  if (!p || !Number.isInteger(p.id) || p.exp < now / 1000) return null;
  return { id: p.id, first_name: p.n, username: p.u };
}
