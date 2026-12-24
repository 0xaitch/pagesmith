import { describe, expect, it } from "vitest";
import { afterEach, vi } from "vitest";
import { makeLoginLink, makeSessionCookie, readLoginLink, readSession } from "@/lib/web-session";
import { allowedIds, isAllowed, signInitData, verifyInitData } from "./auth";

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

describe("website login link from the bot", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("works for its user, and not once edited, signed elsewhere or expired", () => {
    vi.stubEnv("SESSION_SECRET", "s1");
    const t = makeLoginLink({ id: 42, first_name: "Ada" }, now);
    const r = readLoginLink(t, now);
    expect(r).toMatchObject({ user: { id: 42, first_name: "Ada" } });
    expect(typeof (r as { nonce: string }).nonce).toBe("string");
    expect(makeLoginLink({ id: 42, first_name: "Ada" }, now)).not.toBe(t); // each one is new

    const [, mac] = t.split(".");
    const forged = Buffer.from(JSON.stringify({ id: 1, n: "Eve", exp: 9e9, nonce: "x" })).toString("base64url");
    expect(readLoginLink(`${forged}.${mac}`, now)).toBeNull();
    expect(readLoginLink(t, now + 11 * 60 * 1000)).toBe("expired");
    vi.stubEnv("SESSION_SECRET", "s2");
    expect(readLoginLink(t, now)).toBeNull();
  });

  it("can't be used as a session cookie, or the other way round", () => {
    vi.stubEnv("SESSION_SECRET", "s1");
    const t = makeLoginLink({ id: 42, first_name: "Ada" }, now);
    expect(readSession(new Request("https://x/", { headers: { cookie: `ps_session=${t}` } }), now)).toBeNull();
    const cookie = makeSessionCookie({ id: 42, first_name: "Ada" }, now).split(";")[0].slice("ps_session=".length);
    expect(readLoginLink(cookie, now)).toBeNull();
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
