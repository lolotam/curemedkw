create table public.curemed_higgsfield_states (
  id text primary key,
  owner_id uuid not null references auth.users(id) on delete cascade,
  sealed text not null,
  expires_at timestamptz not null
);

create table public.curemed_higgsfield_connection (
  singleton boolean primary key default true check (singleton),
  generation uuid not null default gen_random_uuid(),
  connection_id uuid,
  sealed text,
  refresh_lease uuid,
  refresh_until timestamptz,
  check ((connection_id is null) = (sealed is null))
);

insert into public.curemed_higgsfield_connection (singleton) values (true);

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
create index curemed_higgsfield_jobs_recoverable on public.curemed_higgsfield_jobs (connection_id)
  where status in ('submitting', 'running');
create or replace function public.curemed_higgsfield_has_recoverable_jobs(p_connection_id uuid)
returns boolean
language sql stable
set search_path = ''
as $$
  select exists (
    select 1 from public.curemed_higgsfield_jobs
    where connection_id = p_connection_id and status in ('submitting', 'running')
  );
$$;

-- Use the permanent singleton row to serialize OAuth state creation, binding changes,
-- and paid job reservations. Refresh uses a separate lease on the same binding ID.
create or replace function public.curemed_higgsfield_store_state(
  p_id text, p_owner_id uuid, p_sealed text, p_expires_at timestamptz,
  p_generation uuid, p_connection_id uuid
)
returns text
language plpgsql
set search_path = ''
as $$
declare
  binding public.curemed_higgsfield_connection%rowtype;
begin
  select * into strict binding from public.curemed_higgsfield_connection where singleton for update;
  if binding.generation is distinct from p_generation or binding.connection_id is distinct from p_connection_id then
    return 'connection_changed';
  end if;
  delete from public.curemed_higgsfield_states where expires_at <= now();
  insert into public.curemed_higgsfield_states (id, owner_id, sealed, expires_at)
  values (p_id, p_owner_id, p_sealed, p_expires_at);
  return 'ok';
end;
$$;

create or replace function public.curemed_higgsfield_change_connection(
  p_generation uuid, p_connection_id uuid, p_new_connection_id uuid, p_sealed text,
  p_expected_sealed text default null, p_reauthorized_sealed text default null
)
returns text
language plpgsql
set search_path = ''
as $$
declare
  binding public.curemed_higgsfield_connection%rowtype;
  blocked boolean;
begin
  select * into strict binding from public.curemed_higgsfield_connection where singleton for update;
  if binding.generation is distinct from p_generation or binding.connection_id is distinct from p_connection_id then
    return 'connection_changed';
  end if;
  blocked := public.curemed_higgsfield_has_recoverable_jobs(binding.connection_id);

  -- The service sends this ciphertext only after comparing the provider profile
  -- to the identity inside the exact credential it read. Keep the job binding.
  if blocked and p_new_connection_id is not null and p_reauthorized_sealed is not null then
    if binding.sealed is distinct from p_expected_sealed then
      return 'connection_changed';
    end if;
    if binding.refresh_until > clock_timestamp() then
      return 'refresh_in_progress';
    end if;
    update public.curemed_higgsfield_connection
    set generation = gen_random_uuid(), sealed = p_reauthorized_sealed, refresh_lease = null, refresh_until = null
    where singleton;
    delete from public.curemed_higgsfield_states;
    return 'reauthorized';
  end if;

  -- Disconnect cancels outstanding OAuth for all admins even if paid jobs keep
  -- the credentials in place. A refused replacement leaves the generation alone.
  if p_new_connection_id is null or not blocked then
    update public.curemed_higgsfield_connection set generation = gen_random_uuid() where singleton;
    delete from public.curemed_higgsfield_states;
  end if;
  if blocked then
    return 'jobs_require_connection';
  end if;
  update public.curemed_higgsfield_connection
  set connection_id = p_new_connection_id, sealed = p_sealed, refresh_lease = null, refresh_until = null
  where singleton;
  return 'ok';
end;
$$;

create or replace function public.curemed_higgsfield_reserve_job(
  p_id uuid, p_owner_id uuid, p_connection_id uuid, p_generation uuid
)
returns text
language plpgsql
set search_path = ''
as $$
declare
  binding_id uuid;
  binding_generation uuid;
begin
  select connection_id, generation into strict binding_id, binding_generation
  from public.curemed_higgsfield_connection where singleton for update;
  if exists (select 1 from public.curemed_higgsfield_jobs where id = p_id and owner_id = p_owner_id) then
    return 'existing';
  end if;
  if binding_id is distinct from p_connection_id or binding_id is null or binding_generation is distinct from p_generation then
    return 'connection_changed';
  end if;
  if not exists (
    select 1 from public.curemed_higgsfield_quotes
    where id = p_id and owner_id = p_owner_id and connection_id = binding_id and expires_at > clock_timestamp()
  ) then
    return 'quote_expired';
  end if;
  insert into public.curemed_higgsfield_jobs (id, owner_id, connection_id, status)
  values (p_id, p_owner_id, binding_id, 'submitting');
  return 'reserved';
end;
$$;

revoke all on function public.curemed_higgsfield_has_recoverable_jobs(uuid),
  public.curemed_higgsfield_store_state(text, uuid, text, timestamptz, uuid, uuid),
  public.curemed_higgsfield_change_connection(uuid, uuid, uuid, text, text, text),
  public.curemed_higgsfield_reserve_job(uuid, uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.curemed_higgsfield_has_recoverable_jobs(uuid),
  public.curemed_higgsfield_store_state(text, uuid, text, timestamptz, uuid, uuid),
  public.curemed_higgsfield_change_connection(uuid, uuid, uuid, text, text, text),
  public.curemed_higgsfield_reserve_job(uuid, uuid, uuid, uuid) to service_role;
