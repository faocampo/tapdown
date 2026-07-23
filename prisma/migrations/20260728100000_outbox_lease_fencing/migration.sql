-- Fence outbox completion/failure writes to the worker that owns the active lease.
alter table public.outbox_events
  add column if not exists lease_owner text;

create index if not exists outbox_events_status_leased_until_attempts_idx
  on public.outbox_events (status, leased_until, attempts);

create or replace function public.claim_outbox_events(
  worker_id text,
  batch_size integer,
  lease_seconds integer,
  max_attempts integer
)
returns setof public.outbox_events
language plpgsql
security definer
set search_path = public
as $$
declare
  bounded_max_attempts integer := greatest(1, least(max_attempts, 100));
begin
  if worker_id is null or worker_id !~ '^[A-Za-z0-9_.:-]{1,128}$' then
    raise exception 'worker_id is invalid' using errcode = '22023';
  end if;

  with exhausted as (
    select event.id
    from public.outbox_events event
    where event.attempts >= bounded_max_attempts
      and (
        event.status = 'pending'
        or (
          event.status = 'processing'
          and event.leased_until is not null
          and event.leased_until < now()
        )
      )
    order by event.available_at, event.created_at, event.id
    for update skip locked
    limit 500
  )
  update public.outbox_events event
  set status = 'dead_letter',
      leased_until = null,
      lease_owner = null,
      last_error = coalesce(last_error, 'Worker lease expired after maximum attempts.')
  from exhausted
  where event.id = exhausted.id;

  return query
  with candidates as (
    select event.id
    from public.outbox_events event
    where (
      event.status = 'pending'
      or (
        event.status = 'processing'
        and event.leased_until is not null
        and event.leased_until < now()
      )
    )
      and event.attempts < bounded_max_attempts
      and event.available_at <= now()
      and (event.leased_until is null or event.leased_until < now())
    order by event.available_at, event.created_at, event.id
    for update skip locked
    limit greatest(1, least(batch_size, 500))
  )
  update public.outbox_events event
  set status = 'processing',
      attempts = event.attempts + 1,
      leased_until = now() + make_interval(secs => greatest(5, least(lease_seconds, 900))),
      lease_owner = worker_id,
      last_error = null
  from candidates
  where event.id = candidates.id
  returning event.*;
end;
$$;

-- Preserve rolling-deployment compatibility for workers using the previous
-- three-argument function while applying the same fencing and attempt ceiling.
create or replace function public.claim_outbox_events(
  worker_id text,
  batch_size integer default 50,
  lease_seconds integer default 30
)
returns setof public.outbox_events
language sql
security definer
set search_path = public
as $$
  select *
  from public.claim_outbox_events(worker_id, batch_size, lease_seconds, 8);
$$;

revoke all on function public.claim_outbox_events(text, integer, integer, integer) from public, anon, authenticated;
revoke all on function public.claim_outbox_events(text, integer, integer) from public, anon, authenticated;
grant execute on function public.claim_outbox_events(text, integer, integer, integer) to service_role;
grant execute on function public.claim_outbox_events(text, integer, integer) to service_role;
