-- Security invariants for browser-visible Supabase tables.
-- Runtime Prisma connections use separate least-privilege roles; migration/owner roles remain schema-only.

do $$
declare
  table_name text;
begin
  foreach table_name in array array[
    'users', 'memberships', 'team_memberships', 'workspaces', 'teams', 'workflows',
    'workflow_states', 'workflow_transitions', 'initiatives', 'projects', 'issues',
    'issue_assignees', 'labels', 'issue_labels', 'comments', 'activities', 'external_links',
    'saved_views', 'integrations', 'webhook_events', 'idempotency_keys',
    'kanban_policies', 'kanban_state_policies', 'kanban_wip_limits', 'kanban_wip_limit_states',
    'kanban_sles', 'kanban_class_policies', 'issue_flow_runs', 'issue_state_transitions',
    'wip_limit_overrides', 'kanban_metric_daily', 'outbox_events', 'issue_blocks',
    'issue_relationships', 'replenishment_decisions', 'kanban_cadence_definitions',
    'kanban_review_sessions', 'kanban_review_snapshots', 'kanban_decisions', 'kanban_experiments',
    'forecast_cache', 'service_relationships', 'kanban_notifications', 'worker_checkpoints'
  ]
  loop
    if to_regclass('public.' || table_name) is not null then
      execute format('alter table public.%I enable row level security', table_name);
      execute format('alter table public.%I force row level security', table_name);
      execute format('revoke all on public.%I from anon', table_name);
    end if;
  end loop;
end $$;

drop policy if exists curve_users_read on public.users;
create policy curve_users_read on public.users
  for select to authenticated
  using (id = auth.uid() or public.curve_shares_workspace(id));

drop policy if exists curve_memberships_read on public.memberships;
create policy curve_memberships_read on public.memberships
  for select to authenticated
  using (user_id = auth.uid() or public.curve_has_workspace_access(workspace_id));

drop policy if exists curve_team_memberships_read on public.team_memberships;
create policy curve_team_memberships_read on public.team_memberships
  for select to authenticated
  using (
    user_id = auth.uid()
    or exists (
      select 1 from public.teams
      where teams.id = team_memberships.team_id
        and public.curve_has_workspace_access(teams.workspace_id)
    )
  );

drop policy if exists curve_workflow_transitions_read on public.workflow_transitions;
create policy curve_workflow_transitions_read on public.workflow_transitions
  for select to authenticated
  using (
    exists (
      select 1 from public.workflows
      where workflows.id = workflow_transitions.workflow_id
        and public.curve_has_workspace_access(workflows.workspace_id)
    )
  );

drop policy if exists curve_issue_assignees_read on public.issue_assignees;
create policy curve_issue_assignees_read on public.issue_assignees
  for select to authenticated
  using (
    exists (
      select 1 from public.issues
      where issues.id = issue_assignees.issue_id
        and public.curve_has_workspace_access(issues.workspace_id)
    )
  );

drop policy if exists curve_issue_labels_read on public.issue_labels;
create policy curve_issue_labels_read on public.issue_labels
  for select to authenticated
  using (
    exists (
      select 1 from public.issues
      where issues.id = issue_labels.issue_id
        and public.curve_has_workspace_access(issues.workspace_id)
    )
  );

drop policy if exists curve_external_links_read on public.external_links;
create policy curve_external_links_read on public.external_links
  for select to authenticated
  using (public.curve_has_workspace_access(workspace_id));

drop policy if exists curve_saved_views_read on public.saved_views;
drop policy if exists curve_workspace_read on public.saved_views;
drop policy if exists saved_view_member_read on public.saved_views;
create policy curve_saved_views_read on public.saved_views
  for select to authenticated
  using (
    owner_id = auth.uid()
    or (
      team_id is not null
      and exists (
        select 1 from public.team_memberships
        where team_memberships.team_id = saved_views.team_id
          and team_memberships.user_id = auth.uid()
      )
    )
  );

drop policy if exists curve_kanban_notifications_read on public.kanban_notifications;
drop policy if exists curve_workspace_read on public.kanban_notifications;
drop policy if exists kanban_notifications_workspace_member_read on public.kanban_notifications;
create policy curve_kanban_notifications_read on public.kanban_notifications
  for select to authenticated
  using (
    recipient_id = auth.uid()
    or (
      recipient_id is null
      and (
        team_id is null
        or exists (
          select 1 from public.team_memberships
          where team_memberships.team_id = kanban_notifications.team_id
            and team_memberships.user_id = auth.uid()
        )
      )
      and public.curve_has_workspace_access(workspace_id)
    )
  );

-- These records are server-owned. RLS is enabled above and this explicit policy documents
-- that authenticated browser roles have no direct access even if a future grant is added.
do $$
declare
  table_name text;
begin
  foreach table_name in array array['integrations', 'webhook_events', 'idempotency_keys', 'outbox_events', 'worker_checkpoints']
  loop
    if to_regclass('public.' || table_name) is not null then
      execute format('drop policy if exists curve_server_only on public.%I', table_name);
      execute format('create policy curve_server_only on public.%I for all to authenticated using (false) with check (false)', table_name);
      execute format('revoke all on public.%I from anon, authenticated', table_name);
    end if;
  end loop;
end $$;
