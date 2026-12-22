import { describe, expect, it } from "vitest";
import { afterEach, vi } from "vitest";
import { makeSessionCookie, readSession } from "@/lib/web-session";
import { allowedIds, isAllowed, signInitData, signLoginWidget, verifyInitData, verifyLoginWidget } from "./auth";

const TOKEN = "123456:TEST-token";
const now = Date.UTC(2026, 11, 18, 12);

/** Builds initData the way Telegram does. */
function initData(fields: Record<string, string>, token = TOKEN): string {
  const check = Object.keys(fields).sort().map((k) => `${k}=${fields[k]}`).join("\n");
  return new URLSearchParams({ ...fields, hash: signInitData(check, token) }).toString();
}
const user = JSON.stringify({ id: 42, first_name: "Ada", username: "ada" });
const fresh = String(Math.floor(now / 1000) - 60);

describe("Telegram login", () => {
  it("accepts data signed for this bot", () => {
    const r = verifyInitData(initData({ auth_date: fresh, query_id: "AAE", user, signature: "abc" }), TOKEN, 86400, now);
    expect(r).toMatchObject({ ok: true, user: { id: 42, first_name: "Ada" } });
  });

  it("rejects data signed for another bot", () => {
    const r = verifyInitData(initData({ auth_date: fresh, user }, "999:other"), TOKEN, 86400, now);
    expect(r).toEqual({ ok: false, reason: "Login data signature does not match" });
  });

  it("rejects data changed after signing", () => {
    const d = initData({ auth_date: fresh, user }).replace("Ada", "Eve");
    expect(verifyInitData(d, TOKEN, 86400, now).ok).toBe(false);
  });

  it("rejects old logins and missing data", () => {
    const old = String(Math.floor(now / 1000) - 2 * 86400);
    expect(verifyInitData(initData({ auth_date: old, user }), TOKEN, 86400, now)).toMatchObject({ ok: false, reason: expect.stringContaining("expired") });
    expect(verifyInitData("", TOKEN).ok).toBe(false);
    expect(verifyInitData("user=x", TOKEN).ok).toBe(false);
  });
});

describe("allowlist", () => {
  it("reads comma separated ids and ignores junk", () => {
    expect([...allowedIds(" 42, 7 ,abc,,-1")]).toEqual([42, 7]);
    expect(isAllowed(42, "42,7")).toBe(true);
    expect(isAllowed(8, "42,7")).toBe(false);
    expect(isAllowed(42, undefined)).toBe(false);
  });
});

describe("website login (Telegram login widget)", () => {
  const widget = (fields: Record<string, string | number>, token = TOKEN) => {
    const check = Object.keys(fields).sort().map((k) => `${k}=${fields[k]}`).join("\n");
    return { ...fields, hash: signLoginWidget(check, token) };
  };
  const now2 = Math.floor(now / 1000) - 30;

  it("accepts data signed for this bot", () => {
    const r = verifyLoginWidget(widget({ id: 42, first_name: "Ada", username: "ada", auth_date: now2 }), TOKEN, 86400, now);
    expect(r).toMatchObject({ ok: true, user: { id: 42, first_name: "Ada", username: "ada" } });
  });

  it("rejects the mini app's scheme, other bots and edits", () => {
    expect(verifyLoginWidget(widget({ id: 42, first_name: "Ada", auth_date: now2 }, "9:other"), TOKEN, 86400, now).ok).toBe(false);
    expect(verifyLoginWidget({ ...widget({ id: 42, first_name: "Ada", auth_date: now2 }), id: 43 }, TOKEN, 86400, now).ok).toBe(false);
    expect(verifyLoginWidget({ id: 42, auth_date: now2 }, TOKEN, 86400, now).ok).toBe(false);
  });
});

describe("website session cookie", () => {
  afterEach(() => vi.unstubAllEnvs());
  const req = (cookie: string) => new Request("https://x/", { headers: { cookie } });

  it("round-trips, and rejects tampering, other secrets and expiry", () => {
    vi.stubEnv("SESSION_SECRET", "s1");
    const set = makeSessionCookie({ id: 42, first_name: "Ada" }, now);
    const value = set.split(";")[0];
    expect(set).toContain("HttpOnly");
    expect(readSession(req(`a=b; ${value}`), now)).toMatchObject({ id: 42, first_name: "Ada" });

    const [name, rest] = value.split("=");
    const [payload, mac] = rest.split(".");
    const forged = Buffer.from(JSON.stringify({ id: 1, n: "Eve", exp: 9e9 })).toString("base64url");
    expect(readSession(req(`${name}=${forged}.${mac}`), now)).toBeNull();
    expect(readSession(req(value), now + 31 * 86400 * 1000)).toBeNull();
    vi.stubEnv("SESSION_SECRET", "s2");
    expect(readSession(req(`${name}=${payload}.${mac}`), now)).toBeNull();
  });
});

describe("open access", () => {
  it("lets anyone in only when switched on", () => {
    expect(isAllowed(8, "42", "true")).toBe(true);
    expect(isAllowed(8, "42", "false")).toBe(false);
    expect(isAllowed(8, "42", undefined)).toBe(false);
  });
});
