-- Reclaim processing events whose worker lease expired after a crash or termination.
create or replace function public.claim_outbox_events(worker_id text, batch_size integer default 50, lease_seconds integer default 30)
returns setof outbox_events
language plpgsql
security definer
set search_path = public
as $$
begin
  return query
  with candidates as (
    select id
    from outbox_events
    where (
      status = 'pending'
      or (status = 'processing' and leased_until is not null and leased_until < now())
    )
      and available_at <= now()
      and (leased_until is null or leased_until < now())
    order by available_at, created_at
    for update skip locked
    limit greatest(1, least(batch_size, 500))
  )
  update outbox_events event
  set status = 'processing',
      attempts = attempts + 1,
      leased_until = now() + make_interval(secs => greatest(5, least(lease_seconds, 900))),
      last_error = null
  from candidates
  where event.id = candidates.id
  returning event.*;
end;
$$;

revoke all on function public.claim_outbox_events(text, integer, integer) from public, anon, authenticated;
grant execute on function public.claim_outbox_events(text, integer, integer) to service_role;
