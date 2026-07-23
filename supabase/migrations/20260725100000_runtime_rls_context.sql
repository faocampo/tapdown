-- Propagate trusted server actor/workspace claims into least-privileged
-- Prisma connections. Browser JWT claims remain the fallback for PostgREST.

create or replace function public.current_actor_id()
returns uuid
language sql
stable
security definer
set search_path = public, auth
as $$
  select case
    when nullif(current_setting('request.jwt.claim.sub', true), '') ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-5][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$'
      then nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
    else auth.uid()
  end;
$$;

create or replace function public.current_workspace_id()
returns uuid
language sql
stable
security definer
set search_path = public, auth
as $$
  select case
    when nullif(current_setting('request.workspace_id', true), '') ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-5][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$'
      then nullif(current_setting('request.workspace_id', true), '')::uuid
    when (auth.jwt() -> 'app_metadata' ->> 'workspace_id') ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-5][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$'
      then (auth.jwt() -> 'app_metadata' ->> 'workspace_id')::uuid
    else null
  end;
$$;

create or replace function public.current_workspace_ids()
returns setof uuid
language sql
stable
security definer
set search_path = public, auth
as $$
  select workspace_id
  from public.memberships
  where user_id = public.current_actor_id()
    and status = 'active'
    and (public.current_workspace_id() is null or workspace_id = public.current_workspace_id());
$$;

revoke all on function public.current_actor_id() from public, anon;
revoke all on function public.current_workspace_id() from public, anon;
revoke all on function public.current_workspace_ids() from public, anon;
grant execute on function public.current_actor_id() to authenticated, service_role;
grant execute on function public.current_workspace_id() to authenticated, service_role;
grant execute on function public.current_workspace_ids() to authenticated, service_role;

-- Runtime role names are deployment-controlled. Grant only when a role exists;
-- migration environments without those roles remain valid and fail closed.
do $$
declare role_name text;
begin
  foreach role_name in array array['curve_web', 'curve_worker', 'curve-web', 'curve-worker'] loop
    if exists (select 1 from pg_roles where rolname = role_name) then
      execute format('grant execute on function public.current_actor_id() to %I', role_name);
      execute format('grant execute on function public.current_workspace_id() to %I', role_name);
      execute format('grant execute on function public.current_workspace_ids() to %I', role_name);
      if to_regprocedure('public.curve_has_workspace_access(uuid)') is not null then
        execute format('grant execute on function public.curve_has_workspace_access(uuid) to %I', role_name);
      end if;
      if to_regprocedure('public.curve_has_team_access(uuid)') is not null then
        execute format('grant execute on function public.curve_has_team_access(uuid) to %I', role_name);
      end if;
      if to_regprocedure('public.lock_kanban_limits(uuid[])') is not null then
        execute format('grant execute on function public.lock_kanban_limits(uuid[]) to %I', role_name);
      end if;
      if to_regprocedure('public.claim_outbox_events(text, integer, integer)') is not null and role_name in ('curve_worker', 'curve-worker') then
        execute format('grant execute on function public.claim_outbox_events(text, integer, integer) to %I', role_name);
      end if;
    end if;
  end loop;
end $$;

do $$
declare role_name text;
declare policy_suffix text;
begin
  foreach role_name in array array['curve_web', 'curve_worker', 'curve-web', 'curve-worker'] loop
    if exists (select 1 from pg_roles where rolname = role_name) then
      policy_suffix := regexp_replace(role_name, '[^a-zA-Z0-9]+', '_', 'g') || '_' || substr(md5(role_name), 1, 8);
      if to_regclass('public.workspaces') is not null then
        execute format('drop policy if exists curve_runtime_workspaces_%s on public.workspaces', policy_suffix);
        execute format('create policy curve_runtime_workspaces_%s on public.workspaces for all to %I using (id = public.current_workspace_id()) with check (id = public.current_workspace_id())', policy_suffix, role_name);
      end if;
      if to_regclass('public.users') is not null then
        execute format('drop policy if exists curve_runtime_users_%s on public.users', policy_suffix);
        execute format('create policy curve_runtime_users_%s on public.users for all to %I using (id = public.current_actor_id() or exists (select 1 from public.memberships where memberships.workspace_id = public.current_workspace_id() and memberships.user_id = users.id and memberships.status = ''active'')) with check (id = public.current_actor_id() or exists (select 1 from public.memberships where memberships.workspace_id = public.current_workspace_id() and memberships.user_id = users.id and memberships.status = ''active''))', policy_suffix, role_name);
      end if;
      if to_regclass('public.workflow_states') is not null then
        execute format('drop policy if exists curve_runtime_workflow_states_%s on public.workflow_states', policy_suffix);
        execute format('create policy curve_runtime_workflow_states_%s on public.workflow_states for all to %I using (exists (select 1 from public.workflows where workflows.id = workflow_states.workflow_id and workflows.workspace_id = public.current_workspace_id())) with check (exists (select 1 from public.workflows where workflows.id = workflow_states.workflow_id and workflows.workspace_id = public.current_workspace_id()))', policy_suffix, role_name);
      end if;
      if to_regclass('public.workflow_transitions') is not null then
        execute format('drop policy if exists curve_runtime_workflow_transitions_%s on public.workflow_transitions', policy_suffix);
        execute format('create policy curve_runtime_workflow_transitions_%s on public.workflow_transitions for all to %I using (exists (select 1 from public.workflows where workflows.id = workflow_transitions.workflow_id and workflows.workspace_id = public.current_workspace_id())) with check (exists (select 1 from public.workflows where workflows.id = workflow_transitions.workflow_id and workflows.workspace_id = public.current_workspace_id()))', policy_suffix, role_name);
      end if;
      if to_regclass('public.issue_assignees') is not null then
        execute format('drop policy if exists curve_runtime_issue_assignees_%s on public.issue_assignees', policy_suffix);
        execute format('create policy curve_runtime_issue_assignees_%s on public.issue_assignees for all to %I using (exists (select 1 from public.issues where issues.id = issue_assignees.issue_id and issues.workspace_id = public.current_workspace_id())) with check (exists (select 1 from public.issues where issues.id = issue_assignees.issue_id and issues.workspace_id = public.current_workspace_id()))', policy_suffix, role_name);
      end if;
      if to_regclass('public.issue_labels') is not null then
        execute format('drop policy if exists curve_runtime_issue_labels_%s on public.issue_labels', policy_suffix);
        execute format('create policy curve_runtime_issue_labels_%s on public.issue_labels for all to %I using (exists (select 1 from public.issues where issues.id = issue_labels.issue_id and issues.workspace_id = public.current_workspace_id())) with check (exists (select 1 from public.issues where issues.id = issue_labels.issue_id and issues.workspace_id = public.current_workspace_id()))', policy_suffix, role_name);
      end if;
      if to_regclass('public.kanban_wip_limit_states') is not null then
        execute format('drop policy if exists curve_runtime_wip_limit_states_%s on public.kanban_wip_limit_states', policy_suffix);
        execute format('create policy curve_runtime_wip_limit_states_%s on public.kanban_wip_limit_states for all to %I using (exists (select 1 from public.kanban_wip_limits where kanban_wip_limits.id = kanban_wip_limit_states.limit_id and kanban_wip_limits.workspace_id = public.current_workspace_id())) with check (exists (select 1 from public.kanban_wip_limits where kanban_wip_limits.id = kanban_wip_limit_states.limit_id and kanban_wip_limits.workspace_id = public.current_workspace_id()))', policy_suffix, role_name);
      end if;
      if to_regclass('public.team_memberships') is not null then
        execute format('drop policy if exists curve_runtime_team_memberships_%s on public.team_memberships', policy_suffix);
        execute format('create policy curve_runtime_team_memberships_%s on public.team_memberships for all to %I using (exists (select 1 from public.teams where teams.id = team_memberships.team_id and teams.workspace_id = public.current_workspace_id())) with check (exists (select 1 from public.teams where teams.id = team_memberships.team_id and teams.workspace_id = public.current_workspace_id()))', policy_suffix, role_name);
      end if;
    end if;
  end loop;
end $$;

-- Runtime roles are never table owners and therefore need explicit policies.
-- The application services still enforce team/action authorization; these
-- policies provide the lower-level workspace boundary for accidental leaks.
do $$
declare role_name text;
declare policy_suffix text;
declare table_name text;
begin
  foreach role_name in array array['curve_web', 'curve_worker', 'curve-web', 'curve-worker'] loop
    if exists (select 1 from pg_roles where rolname = role_name) then
      policy_suffix := regexp_replace(role_name, '[^a-zA-Z0-9]+', '_', 'g') || '_' || substr(md5(role_name), 1, 8);
      foreach table_name in array array[
        'activities', 'agent_approvals', 'agent_artifacts', 'agent_environments',
        'agent_provider_connections', 'agent_run_events', 'agent_runs',
        'architecture_components', 'architecture_relationships', 'architecture_reviews',
        'architecture_snapshots', 'comments', 'customer_requests', 'customers',
        'demand_items', 'demand_sources', 'dependency_assumptions', 'evidence',
        'execution_policies', 'execution_spans', 'execution_traces', 'external_links',
        'failure_modes', 'forecast_cache', 'forecast_jobs', 'idempotency_keys',
        'initiatives', 'integrations', 'issue_architecture_links', 'issue_assignees',
        'issue_blocks', 'issue_flow_runs', 'issue_labels', 'issue_relationships',
        'issue_state_transitions', 'issues', 'kanban_cadence_definitions',
        'kanban_class_policies', 'kanban_decisions', 'kanban_experiments',
        'kanban_metric_daily', 'kanban_notifications', 'kanban_policies',
        'kanban_review_sessions', 'kanban_review_snapshots', 'kanban_sles',
        'kanban_state_policies', 'kanban_wip_limit_states', 'kanban_wip_limits',
        'labels', 'memberships', 'model_results', 'notification_preferences',
        'opportunities', 'outbox_events', 'project_decisions', 'project_milestones',
        'project_risks', 'project_updates', 'projects', 'recovery_plans',
        'replenishment_decisions', 'report_approvals', 'report_deliveries',
        'report_sections', 'report_snapshots', 'report_sources', 'report_templates',
        'saved_views', 'service_objectives', 'service_relationships',
        'team_memberships', 'teams', 'threat_findings', 'triage_decisions',
        'ui_annotations', 'ui_evidence', 'users', 'visual_comparisons',
        'webhook_events', 'wip_limit_overrides', 'worker_checkpoints',
        'workflow_states', 'workflow_transitions', 'workflows', 'workspaces'
      ] loop
        if to_regclass(format('public.%I', table_name)) is not null
          and exists (select 1 from information_schema.columns where table_schema = 'public' and information_schema.columns.table_name = table_name and column_name = 'workspace_id') then
          execute format('drop policy if exists curve_runtime_%s on public.%I', policy_suffix, table_name);
          execute format(
            'create policy curve_runtime_%s on public.%I for all to %I using (workspace_id = public.current_workspace_id()) with check (workspace_id = public.current_workspace_id())',
            policy_suffix, table_name, role_name
          );
        end if;
      end loop;
    end if;
  end loop;
end $$;
