-- Supabase browser clients receive workspace-scoped read access only.
-- All mutations remain server-owned through Prisma and therefore have no
-- authenticated-role INSERT, UPDATE, or DELETE policies.

CREATE OR REPLACE FUNCTION public.curve_has_workspace_access(target_workspace_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.memberships
    WHERE workspace_id = target_workspace_id
      AND user_id = auth.uid()
      AND status = 'active'
  );
$$;

CREATE OR REPLACE FUNCTION public.curve_shares_workspace(target_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.memberships mine
    JOIN public.memberships other_membership
      ON other_membership.workspace_id = mine.workspace_id
    WHERE mine.user_id = auth.uid()
      AND mine.status = 'active'
      AND other_membership.user_id = target_user_id
      AND other_membership.status = 'active'
  );
$$;

REVOKE ALL ON FUNCTION public.curve_has_workspace_access(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.curve_shares_workspace(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.curve_has_workspace_access(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.curve_shares_workspace(uuid) TO authenticated;

DO $$
DECLARE
  table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'activities', 'comments', 'external_links', 'forecast_cache', 'initiatives', 'teams', 'workflows',
    'issue_blocks', 'issue_flow_runs', 'issue_relationships', 'issue_state_transitions',
    'issues', 'kanban_cadence_definitions', 'kanban_class_policies', 'kanban_decisions',
    'kanban_experiments', 'kanban_metric_daily', 'kanban_notifications', 'kanban_policies',
    'kanban_review_sessions', 'kanban_review_snapshots', 'kanban_sles', 'kanban_state_policies',
    'kanban_wip_limit_states', 'kanban_wip_limits', 'labels', 'projects',
    'replenishment_decisions', 'saved_views', 'service_relationships', 'wip_limit_overrides'
  ]
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS curve_workspace_read ON public.%I', table_name);
    EXECUTE format(
      'CREATE POLICY curve_workspace_read ON public.%I FOR SELECT TO authenticated USING (public.curve_has_workspace_access(workspace_id))',
      table_name
    );
  END LOOP;
END $$;

DROP POLICY IF EXISTS curve_workspaces_read ON public.workspaces;
CREATE POLICY curve_workspaces_read ON public.workspaces
  FOR SELECT TO authenticated
  USING (public.curve_has_workspace_access(id));

DROP POLICY IF EXISTS curve_users_read ON public.users;
CREATE POLICY curve_users_read ON public.users
  FOR SELECT TO authenticated
  USING (id = auth.uid() OR public.curve_shares_workspace(id));

DROP POLICY IF EXISTS curve_memberships_read ON public.memberships;
CREATE POLICY curve_memberships_read ON public.memberships
  FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR public.curve_has_workspace_access(workspace_id));

DROP POLICY IF EXISTS curve_team_memberships_read ON public.team_memberships;
CREATE POLICY curve_team_memberships_read ON public.team_memberships
  FOR SELECT TO authenticated
  USING (
    user_id = auth.uid()
    OR EXISTS (
      SELECT 1 FROM public.teams
      WHERE teams.id = team_memberships.team_id
        AND public.curve_has_workspace_access(teams.workspace_id)
    )
  );

DROP POLICY IF EXISTS curve_workflow_states_read ON public.workflow_states;
CREATE POLICY curve_workflow_states_read ON public.workflow_states
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.workflows
      WHERE workflows.id = workflow_states.workflow_id
        AND public.curve_has_workspace_access(workflows.workspace_id)
    )
  );

DROP POLICY IF EXISTS curve_workflow_transitions_read ON public.workflow_transitions;
CREATE POLICY curve_workflow_transitions_read ON public.workflow_transitions
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.workflows
      WHERE workflows.id = workflow_transitions.workflow_id
        AND public.curve_has_workspace_access(workflows.workspace_id)
    )
  );

DROP POLICY IF EXISTS curve_issue_assignees_read ON public.issue_assignees;
CREATE POLICY curve_issue_assignees_read ON public.issue_assignees
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.issues
      WHERE issues.id = issue_assignees.issue_id
        AND public.curve_has_workspace_access(issues.workspace_id)
    )
  );

DROP POLICY IF EXISTS curve_issue_labels_read ON public.issue_labels;
CREATE POLICY curve_issue_labels_read ON public.issue_labels
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.issues
      WHERE issues.id = issue_labels.issue_id
        AND public.curve_has_workspace_access(issues.workspace_id)
    )
  );

-- Operational and integration records are server-only. Explicit deny policies
-- make this intent auditable while the service role and database owner remain
-- able to process queues and integrations.
DO $$
DECLARE
  table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'idempotency_keys', 'integrations', 'outbox_events', 'webhook_events', 'worker_checkpoints'
  ]
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS curve_server_only ON public.%I', table_name);
    EXECUTE format(
      'CREATE POLICY curve_server_only ON public.%I FOR ALL TO authenticated USING (false) WITH CHECK (false)',
      table_name
    );
  END LOOP;
END $$;
