/**
 * Database access (Neon serverless Postgres over HTTP). Every query is scoped to a Telegram user
 * id that the caller has already verified.
 */
import { neon } from "@neondatabase/serverless";
import type { RunState } from "@/lib/onepager/pipeline";
import type { Intake, LibraryItem, Offer } from "@/lib/onepager/types";
import type { TelegramUser } from "@/lib/telegram/auth";

let client: ReturnType<typeof neon> | undefined;
function sql() {
  if (!client) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("DATABASE_URL is not set");
    client = neon(url);
  }
  return client;
}

async function q<T>(text: string, params: unknown[] = []): Promise<T[]> {
  return (await sql().query(text, params)) as T[];
}

/* ---------------- users and profiles ---------------- */

export async function upsertUser(u: TelegramUser): Promise<void> {
  await q(
    `insert into users (telegram_id, first_name, username) values ($1, $2, $3)
     on conflict (telegram_id) do update set first_name = excluded.first_name, username = excluded.username, last_seen = now()`,
    [u.id, u.first_name, u.username ?? null],
  );
}

/** Marks a website login link as used. False if it already was. */
export async function useLoginLink(nonce: string): Promise<boolean> {
  await q(`delete from used_login_links where used_at < now() - interval '1 day'`);
  const r = await q(`insert into used_login_links (nonce) values ($1) on conflict do nothing returning nonce`, [nonce]);
  return r.length > 0;
}

export interface Profile { offer: Offer | null; library: LibraryItem[] }

export async function getProfile(userId: number): Promise<Profile> {
  const rows = await q<Profile>(`select offer, library from profiles where telegram_id = $1`, [userId]);
  return rows[0] ?? { offer: null, library: [] };
}

export async function saveProfile(userId: number, p: Profile): Promise<void> {
  await q(
    `insert into profiles (telegram_id, offer, library) values ($1, $2, $3)
     on conflict (telegram_id) do update set offer = excluded.offer, library = excluded.library, updated_at = now()`,
    [userId, JSON.stringify(p.offer), JSON.stringify(p.library)],
  );
}

/* ---------------- runs ---------------- */

export type RunStatus = "queued" | "running" | "done" | "failed";

export interface RunRow {
  id: string;
  telegram_id: number;
  status: RunStatus;
  intake: Intake;
  offer: Offer;
  library: LibraryItem[];
  state: RunState | null;
  error: string | null;
  lock_until: string | null;
  claims: number;
  created_at: string;
  updated_at: string;
}

const fixId = (r: RunRow): RunRow => ({ ...r, telegram_id: Number(r.telegram_id) });

export async function createRun(userId: number, intake: Intake, offer: Offer, library: LibraryItem[]): Promise<string> {
  const rows = await q<{ id: string }>(
    `insert into runs (telegram_id, intake, offer, library) values ($1, $2, $3, $4) returning id`,
    [userId, JSON.stringify(intake), JSON.stringify(offer), JSON.stringify(library)],
  );
  return rows[0].id;
}

/**
 * Takes the run for one step: only if it is waiting, or running with no live lock. Returns null
 * when it is finished or another request is already on it. The lock outlasts a step's longest run.
 */
export async function claimRun(id: string, lockSeconds: number): Promise<RunRow | null> {
  const rows = await q<RunRow>(
    `update runs set status = 'running', lock_until = now() + make_interval(secs => $2), updated_at = now()
     where id = $1 and status in ('queued', 'running') and (lock_until is null or lock_until < now())
     returning *`,
    [id, lockSeconds],
  );
  return rows[0] ? fixId(rows[0]) : null;
}

/**
 * Takes the oldest run that is waiting, or was left by a worker that died (its lock ran out).
 * For the Claude Code worker, which picks up whatever is waiting rather than a given run.
 */
export async function claimNextRun(lockSeconds: number): Promise<RunRow | null> {
  const rows = await q<RunRow>(
    `update runs set status = 'running', lock_until = now() + make_interval(secs => $1), claims = claims + 1, updated_at = now()
     where id = (
       select id from runs
       where status in ('queued', 'running') and (lock_until is null or lock_until < now())
       order by created_at limit 1
       for update skip locked
     )
     returning *`,
    [lockSeconds],
  );
  return rows[0] ? fixId(rows[0]) : null;
}

/** Keeps a run's lock while a worker is still on it. */
export async function extendLock(id: string, lockSeconds: number): Promise<void> {
  await q(`update runs set lock_until = now() + make_interval(secs => $2) where id = $1 and status = 'running'`, [id, lockSeconds]);
}

/** Saves a finished step and releases the lock. */
export async function saveStep(id: string, state: RunState, status: "running" | "done"): Promise<void> {
  await q(`update runs set state = $2, status = $3, lock_until = null, updated_at = now() where id = $1`, [id, JSON.stringify(state), status]);
}

export async function failRun(id: string, error: string): Promise<void> {
  await q(`update runs set status = 'failed', error = $2, lock_until = null, updated_at = now() where id = $1`, [id, error.slice(0, 500)]);
}

/**
 * Puts a failed or stalled run (its step died without saving) back in the queue, keeping its
 * progress. Only the run's owner can do this. Returns whether it was requeued.
 */
export async function requeueRun(id: string, userId: number): Promise<boolean> {
  const rows = await q(
    `update runs set status = 'queued', error = null, lock_until = null, updated_at = now()
     where id = $1 and telegram_id = $2
       and (status = 'failed' or ((status = 'queued' and updated_at < now() - interval '15 minutes') or (status = 'running' and lock_until < now())))
     returning id`,
    [id, userId],
  );
  return rows.length > 0;
}

export async function getRun(id: string): Promise<RunRow | null> {
  const rows = await q<RunRow>(`select * from runs where id = $1`, [id]);
  return rows[0] ? fixId(rows[0]) : null;
}

/** How many one-pagers were started in the last 24 hours: by one user, or by everyone. */
export async function runsInLastDay(userId?: number): Promise<number> {
  const rows = userId == null
    ? await q<{ n: number }>(`select count(*)::int as n from runs where created_at > now() - interval '24 hours'`)
    : await q<{ n: number }>(`select count(*)::int as n from runs where telegram_id = $1 and created_at > now() - interval '24 hours'`, [userId]);
  return rows[0]?.n ?? 0;
}

export interface RunSummary {
  id: string;
  status: RunStatus;
  buyer: string;
  step: string | null;
  total: number | null;
  error: string | null;
  stalled: boolean;
  created_at: string;
}

/** A user's latest runs, small enough to poll: no drafts, just where each one is. */
export async function listRuns(userId: number, limit = 10): Promise<RunSummary[]> {
  return q<RunSummary>(
    `select id, status, error, created_at,
            intake->>'buyerRole' || ' at ' || (intake->>'buyerCompany') as buyer,
            state->>'next' as step,
            (state->'result'->'review'->>'total')::int as total,
            ((status = 'queued' and updated_at < now() - interval '15 minutes') or (status = 'running' and lock_until < now())) as stalled
     from runs where telegram_id = $1 order by created_at desc limit $2`,
    [userId, limit],
  );
}
