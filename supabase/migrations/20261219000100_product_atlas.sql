create table public.product_atlas_quotes (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  product_id uuid not null,
  params jsonb not null,
  expires_at timestamptz not null
);

create table public.product_atlas_jobs (
  id uuid primary key,
  owner_id uuid not null references auth.users(id) on delete cascade,
  product_id uuid not null,
  status text not null check (status in ('submitting', 'running', 'succeeded', 'failed', 'unknown')),
  provider_id text,
  outputs text[] not null default '{}',
  created_at timestamptz not null default now()
);

alter table public.product_atlas_quotes enable row level security;
alter table public.product_atlas_jobs enable row level security;

revoke all on public.product_atlas_quotes, public.product_atlas_jobs from public, anon, authenticated;
grant select, insert on public.product_atlas_quotes to service_role;
grant select, insert, update on public.product_atlas_jobs to service_role;

create index product_atlas_quotes_expiry on public.product_atlas_quotes (expires_at);

-- Quote activity clears expired request payloads in bounded batches. Jobs retain their own receipts.
create function public.prune_expired_product_atlas_quotes()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  with expired as (
    select q.id
    from public.product_atlas_quotes q
    where q.expires_at <= statement_timestamp()
    order by q.expires_at
    limit 100
    for update skip locked
  )
  delete from public.product_atlas_quotes q
  using expired
  where q.id = expired.id;
  return null;
end;
$$;

revoke all on function public.prune_expired_product_atlas_quotes() from public, anon, authenticated, service_role;

create trigger prune_expired_product_atlas_quotes
before insert on public.product_atlas_quotes
for each statement execute function public.prune_expired_product_atlas_quotes();

-- The quote ID is the durable submission key. Only the winning reservation calls Atlas.
create function public.reserve_product_atlas_job(quote_id uuid, actor_id uuid)
returns setof public.product_atlas_jobs
language sql
security invoker
set search_path = ''
as $$
  insert into public.product_atlas_jobs (id, owner_id, product_id, status)
  select q.id, q.owner_id, q.product_id, 'submitting'
  from public.product_atlas_quotes q
  where q.id = quote_id and q.owner_id = actor_id and q.expires_at > statement_timestamp()
  on conflict (id) do nothing
  returning *;
$$;

revoke all on function public.reserve_product_atlas_job(uuid, uuid) from public, anon, authenticated;
grant execute on function public.reserve_product_atlas_job(uuid, uuid) to service_role;
