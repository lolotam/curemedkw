create table public.curemed_higgsfield_states (
  id text primary key,
  owner_id uuid not null references auth.users(id) on delete cascade,
  sealed text not null,
  expires_at timestamptz not null
);

create table public.curemed_higgsfield_connection (
  singleton boolean primary key default true check (singleton),
  connection_id uuid not null,
  sealed text not null,
  refresh_lease uuid,
  refresh_until timestamptz
);

create table public.curemed_higgsfield_quotes (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  connection_id uuid not null,
  params jsonb not null,
  credits numeric check (credits >= 0),
  expires_at timestamptz not null
);

-- A quote is also the idempotency key. Only the winner of the insert submits.
create table public.curemed_higgsfield_jobs (
  id uuid primary key,
  owner_id uuid not null references auth.users(id) on delete cascade,
  connection_id uuid not null,
  status text not null check (status in ('submitting','running','succeeded','failed','unknown')),
  provider_ids text[] not null default '{}',
  outputs text[] not null default '{}',
  created_at timestamptz not null default now()
);

alter table public.curemed_higgsfield_states enable row level security;
alter table public.curemed_higgsfield_connection enable row level security;
alter table public.curemed_higgsfield_quotes enable row level security;
alter table public.curemed_higgsfield_jobs enable row level security;

revoke all on public.curemed_higgsfield_states, public.curemed_higgsfield_connection,
  public.curemed_higgsfield_quotes, public.curemed_higgsfield_jobs from public, anon, authenticated;
grant select, insert, update, delete on public.curemed_higgsfield_states, public.curemed_higgsfield_connection,
  public.curemed_higgsfield_quotes, public.curemed_higgsfield_jobs to service_role;

create index curemed_higgsfield_states_expiry on public.curemed_higgsfield_states (expires_at);
create index curemed_higgsfield_quotes_expiry on public.curemed_higgsfield_quotes (expires_at);
create index curemed_higgsfield_jobs_owner on public.curemed_higgsfield_jobs (owner_id, created_at desc);
