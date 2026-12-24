-- Pagesmith database (Postgres, e.g. Neon). Safe to run more than once.

-- Everyone who has opened the mini app (only allowlisted Telegram accounts get this far).
create table if not exists users (
  telegram_id bigint primary key,
  first_name  text not null,
  username    text,
  created_at  timestamptz not null default now(),
  last_seen   timestamptz not null default now()
);

-- Each user's offer and content library, entered once and reused for every one-pager.
create table if not exists profiles (
  telegram_id bigint primary key references users (telegram_id) on delete cascade,
  offer       jsonb,
  library     jsonb not null default '[]',
  updated_at  timestamptz not null default now()
);

-- One row per one-pager request. `state` is the pipeline's saved progress (see lib/onepager/pipeline.ts),
-- so each step can run in its own short request. Offer and library are copied in, so editing the
-- profile mid-run does not change a run already under way.
create table if not exists runs (
  id          uuid primary key default gen_random_uuid(),
  telegram_id bigint not null references users (telegram_id) on delete cascade,
  status      text not null default 'queued' check (status in ('queued', 'running', 'done', 'failed')),
  intake      jsonb not null,
  offer       jsonb not null,
  library     jsonb not null,
  state       jsonb,
  error       text,
  -- Set while a step is working on the run, so two workers never work on it at once.
  lock_until  timestamptz,
  -- How many times a worker has picked the run up; a run that keeps dying is given up on.
  claims      int not null default 0,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- For databases made before the column existed.
alter table runs add column if not exists claims int not null default 0;

-- Website login links already used, so each works once. Old ones are cleared as new ones are used.
create table if not exists used_login_links (
  nonce   text primary key,
  used_at timestamptz not null default now()
);

create index if not exists runs_by_user on runs (telegram_id, created_at desc);
