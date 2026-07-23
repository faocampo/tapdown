-- Curve Kanban tenant isolation, operational constraints, outbox leasing, and observation-mode backfill.

create unique index if not exists kanban_policy_one_draft_per_workflow
  on kanban_policies (workflow_id)
  where status = 'draft';

create unique index if not exists kanban_policy_one_active_per_workflow
  on kanban_policies (workflow_id)
  where status in ('observing', 'enforced');

create unique index if not exists issue_one_active_flow_run
  on issue_flow_runs (issue_id)
  where delivered_at is null and cancelled_at is null;

create unique index if not exists kanban_policy_one_default_sle
  on kanban_sles (policy_id)
  where class_of_service is null;

-- PostgreSQL enum-to-text casts are not immutable and therefore cannot appear in
-- index expressions. Separate partial indexes preserve NULL dimension semantics.
create unique index if not exists kanban_metric_daily_unique_workflow
  on kanban_metric_daily (workspace_id, team_id, workflow_id, reporting_date)
  where state_id is null and class_of_service is null;
create unique index if not exists kanban_metric_daily_unique_state
  on kanban_metric_daily (workspace_id, team_id, workflow_id, reporting_date, state_id)
  where state_id is not null and class_of_service is null;
create unique index if not exists kanban_metric_daily_unique_class
  on kanban_metric_daily (workspace_id, team_id, workflow_id, reporting_date, class_of_service)
  where state_id is null and class_of_service is not null;
create unique index if not exists kanban_metric_daily_unique_state_class
  on kanban_metric_daily (workspace_id, team_id, workflow_id, reporting_date, state_id, class_of_service)
  where state_id is not null and class_of_service is not null;

create index if not exists kanban_active_flow_lookup
  on issue_flow_runs (workspace_id, team_id, workflow_id, class_of_service, committed_at)
  where delivered_at is null and cancelled_at is null;

create index if not exists kanban_open_override_expiry
  on wip_limit_overrides (workspace_id, expires_at)
  where resolved_at is null;

alter table kanban_wip_limits
  add constraint kanban_wip_limit_positive check (max_items > 0);
alter table kanban_sles
  add constraint kanban_sle_probability_range check (target_probability between 1 and 100),
  add constraint kanban_sle_target_positive check (target_seconds > 0);
alter table issue_flow_runs
  add constraint issue_flow_run_terminal_once check (not (delivered_at is not null and cancelled_at is not null));
alter table wip_limit_overrides
  add constraint wip_override_reason_present check (length(btrim(reason)) > 0);

create or replace function public.lock_kanban_limits(limit_ids uuid[])
returns void
language plpgsql
security definer
set search_path = public
as $$
declare target uuid;
begin
  foreach target in array array(select value from unnest(limit_ids) value order by value::text)
  loop
    perform pg_advisory_xact_lock(hashtextextended(target::text, 1947));
  end loop;
end;
$$;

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
    where status = 'pending'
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

revoke all on function public.lock_kanban_limits(uuid[]) from public, anon, authenticated;
revoke all on function public.claim_outbox_events(text, integer, integer) from public, anon, authenticated;
grant execute on function public.lock_kanban_limits(uuid[]) to service_role;
grant execute on function public.claim_outbox_events(text, integer, integer) to service_role;

do $$
declare table_name text;
begin
  foreach table_name in array array[
    'kanban_policies', 'kanban_state_policies', 'kanban_wip_limits', 'kanban_wip_limit_states',
    'kanban_sles', 'kanban_class_policies', 'issue_flow_runs', 'issue_state_transitions',
    'wip_limit_overrides', 'kanban_metric_daily', 'outbox_events', 'issue_blocks',
    'issue_relationships', 'replenishment_decisions', 'kanban_cadence_definitions',
    'kanban_review_sessions', 'kanban_review_snapshots', 'kanban_decisions',
    'kanban_experiments', 'forecast_cache', 'service_relationships', 'kanban_notifications',
    'worker_checkpoints'
  ]
  loop
    execute format('alter table public.%I enable row level security', table_name);
    execute format(
      'create policy %I on public.%I for select using (workspace_id in (select public.current_workspace_ids()))',
      table_name || '_workspace_member_read', table_name
    );
    execute format('revoke insert, update, delete on public.%I from anon, authenticated', table_name);
  end loop;
end $$;

-- Existing issues receive conservative lifecycle metadata. Estimated rows remain visible but are
-- excluded from cycle-time percentiles and forecasting until exact transition evidence exists.
update issues
set current_state_entered_at = coalesce(current_state_entered_at, updated_at),
    class_of_service = coalesce(class_of_service, 'standard'::"ClassOfService")
where current_state_entered_at is null or class_of_service is null;

with workflow_defaults as (
  select
    workflow.id as workflow_id,
    workflow.workspace_id,
    (select state.id from workflow_states state where state.workflow_id = workflow.id and state.category = 'started' order by state.position limit 1) commitment_state_id,
    (select state.id from workflow_states state where state.workflow_id = workflow.id and state.category = 'completed' order by state.position limit 1) delivery_state_id,
    (select membership.user_id from memberships membership where membership.workspace_id = workflow.workspace_id and membership.status = 'active' order by case membership.role when 'admin' then 0 when 'manager' then 1 else 2 end, membership.created_at limit 1) actor_id
  from workflows workflow
), inserted_policies as (
  insert into kanban_policies (
    id, workspace_id, workflow_id, version, status, unit_of_value_name, unit_of_value_description,
    commitment_state_id, delivery_state_id, working_agreement, created_by, published_by,
    created_at, updated_at, published_at, effective_at
  )
  select
    gen_random_uuid(), workspace_id, workflow_id, 1, 'observing', 'Issue',
    'A customer or product outcome represented by one issue.', commitment_state_id, delivery_state_id,
    'Pull eligible work only when capacity is available. Record and resolve blocked work explicitly.',
    actor_id, actor_id, now(), now(), now(), now()
  from workflow_defaults defaults
  where commitment_state_id is not null and delivery_state_id is not null and actor_id is not null
    and not exists (select 1 from kanban_policies policy where policy.workflow_id = defaults.workflow_id)
  returning id, workspace_id, workflow_id
)
insert into kanban_state_policies (
  id, workspace_id, policy_id, state_id, flow_kind, entry_policy, exit_policy, pull_policy, blocking_policy, completion_policy
)
select
  gen_random_uuid(), policy.workspace_id, policy.id, state.id,
  case when state.category = 'completed' then 'finished'::"KanbanFlowKind"
       when state.category in ('backlog', 'unstarted') then 'queue'::"KanbanFlowKind"
       else 'active'::"KanbanFlowKind" end,
  'The unit of value is understood and the previous exit policy is satisfied.',
  'State-specific work and evidence are complete.',
  'Pull only when the destination has capacity and entry criteria are satisfied.',
  'Record blocker category, reason, owner, expected resolution, and escalation time.',
  'Update delivery evidence and notify affected collaborators.'
from inserted_policies policy
join workflow_states state on state.workflow_id = policy.workflow_id;

insert into kanban_wip_limits (id, workspace_id, policy_id, name, max_items, scope, allow_override)
select
  gen_random_uuid(), policy.workspace_id, policy.id, 'Workflow WIP',
  greatest(1, (
    select count(*)::integer from issues issue
    join workflow_states state on state.id = issue.state_id
    join teams team on team.id = issue.team_id
    where team.workflow_id = policy.workflow_id and state.category = 'started' and issue.archived_at is null
  )),
  'workflow', true
from kanban_policies policy
where policy.version = 1 and policy.status = 'observing'
  and not exists (select 1 from kanban_wip_limits limit_record where limit_record.policy_id = policy.id);

insert into kanban_sles (id, workspace_id, policy_id, class_of_service, target_probability, target_seconds)
select gen_random_uuid(), policy.workspace_id, policy.id, null, 85, 691200
from kanban_policies policy
where policy.version = 1 and policy.status = 'observing'
  and not exists (select 1 from kanban_sles sle where sle.policy_id = policy.id and sle.class_of_service is null);

insert into kanban_class_policies (id, workspace_id, policy_id, key, name, description, color, is_enabled, manager_only, requires_due_date)
select gen_random_uuid(), policy.workspace_id, policy.id, class.key, class.name, class.description, class.color, true, class.manager_only, class.requires_due_date
from kanban_policies policy
cross join (values
  ('standard'::"ClassOfService", 'Standard', 'Queue-based service ordered by replenishment rank.', '#6366f1', false, false),
  ('fixed_date'::"ClassOfService", 'Fixed Date', 'Date-sensitive work ordered by latest responsible start.', '#f59e0b', false, true),
  ('expedite'::"ClassOfService", 'Expedite', 'Urgent work selected by a manager.', '#dc2626', true, false),
  ('intangible'::"ClassOfService", 'Intangible', 'Improvement work without a required date.', '#0d9488', false, false)
) as class(key, name, description, color, manager_only, requires_due_date)
where not exists (select 1 from kanban_class_policies existing where existing.policy_id = policy.id and existing.key = class.key);
