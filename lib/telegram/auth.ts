/**
 * Telegram mini app login. When the bot opens the app, Telegram hands it `initData`: a query
 * string about the user, signed with a key derived from the bot token. Checking that signature on
 * the server is the whole login: no passwords, no cookies.
 * https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app
 */
import { createHash, createHmac, timingSafeEqual } from "node:crypto";

export interface TelegramUser {
  id: number;
  first_name: string;
  last_name?: string;
  username?: string;
}

export type InitDataCheck =
  | { ok: true; user: TelegramUser; authDate: number }
  | { ok: false; reason: string };

/** Signs a data-check string the way Telegram does. Exported for tests. */
export function signInitData(dataCheckString: string, botToken: string): string {
  const secret = createHmac("sha256", "WebAppData").update(botToken).digest();
  return createHmac("sha256", secret).update(dataCheckString).digest("hex");
}

/**
 * Checks initData came from Telegram for this bot and is recent.
 * @param maxAgeSeconds how old a login may be; the app is reopened from the bot to refresh it.
 */
export function verifyInitData(initData: string, botToken: string, maxAgeSeconds = 24 * 3600, now = Date.now()): InitDataCheck {
  if (!initData) return { ok: false, reason: "No Telegram login data" };
  const params = new URLSearchParams(initData);
  const hash = params.get("hash");
  if (!hash) return { ok: false, reason: "Login data is not signed" };

  // Every field except the hash, sorted by name, as key=value lines.
  const dataCheckString = [...params.entries()]
    .filter(([k]) => k !== "hash")
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join("\n");

  const expected = Buffer.from(signInitData(dataCheckString, botToken), "hex");
  const given = Buffer.from(hash, "hex");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    return { ok: false, reason: "Login data signature does not match" };
  }

  const authDate = Number(params.get("auth_date"));
  if (!Number.isFinite(authDate) || now / 1000 - authDate > maxAgeSeconds) {
    return { ok: false, reason: "Login has expired; reopen Pagesmith from the bot" };
  }

  try {
    const user = JSON.parse(params.get("user") ?? "") as TelegramUser;
    if (typeof user?.id !== "number") throw new Error();
    return { ok: true, user, authDate };
  } catch {
    return { ok: false, reason: "Login data has no user" };
  }
}

/**
 * "Log in with Telegram" on the website: the widget hands the page the user's details, signed
 * with SHA-256 of the bot token (a different scheme from the mini app's).
 * https://core.telegram.org/widgets/login#checking-authorization
 */
export function signLoginWidget(dataCheckString: string, botToken: string): string {
  const secret = createHash("sha256").update(botToken).digest();
  return createHmac("sha256", secret).update(dataCheckString).digest("hex");
}

export function verifyLoginWidget(data: Record<string, unknown>, botToken: string, maxAgeSeconds = 24 * 3600, now = Date.now()): InitDataCheck {
  const hash = typeof data.hash === "string" ? data.hash : "";
  if (!hash) return { ok: false, reason: "Login data is not signed" };
  const fields = Object.entries(data)
    .filter(([k, v]) => k !== "hash" && v !== undefined && v !== null && v !== "")
    .map(([k, v]) => [k, String(v)] as const)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const expected = Buffer.from(signLoginWidget(fields.map(([k, v]) => `${k}=${v}`).join("\n"), botToken), "hex");
  const given = Buffer.from(hash, "hex");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return { ok: false, reason: "Login data signature does not match" };
  const authDate = Number(data.auth_date);
  if (!Number.isFinite(authDate) || now / 1000 - authDate > maxAgeSeconds) return { ok: false, reason: "Login has expired; please log in again" };
  const id = Number(data.id);
  if (!Number.isInteger(id) || id <= 0) return { ok: false, reason: "Login data has no user" };
  return {
    ok: true, authDate,
    user: { id, first_name: String(data.first_name ?? ""), last_name: data.last_name ? String(data.last_name) : undefined, username: data.username ? String(data.username) : undefined },
  };
}

/** Telegram user ids allowed to use Pagesmith, from ALLOWED_TELEGRAM_IDS (comma separated). */
export function allowedIds(env = process.env.ALLOWED_TELEGRAM_IDS): Set<number> {
  return new Set((env ?? "").split(",").map((s) => Number(s.trim())).filter((n) => Number.isInteger(n) && n > 0));
}

/** Whether Pagesmith is open to every Telegram account (OPEN_ACCESS=true) rather than an allowlist. */
export const isOpen = (open = process.env.OPEN_ACCESS) => open === "true";

export function isAllowed(userId: number, env = process.env.ALLOWED_TELEGRAM_IDS, open = process.env.OPEN_ACCESS): boolean {
  return isOpen(open) || allowedIds(env).has(userId);
}
