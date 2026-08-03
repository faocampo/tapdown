-- RLS policies decide which rows an authenticated browser client may read.
-- PostgreSQL table privileges are required in addition to those policies.

GRANT USAGE ON SCHEMA public TO authenticated;

DO $$
DECLARE
  table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'activities', 'comments', 'external_links', 'forecast_cache', 'initiatives', 'teams', 'workflows',
    'issue_assignees', 'issue_blocks', 'issue_flow_runs', 'issue_labels', 'issue_relationships',
    'issue_state_transitions', 'issues', 'kanban_cadence_definitions', 'kanban_class_policies',
    'kanban_decisions', 'kanban_experiments', 'kanban_metric_daily', 'kanban_notifications',
    'kanban_policies', 'kanban_review_sessions', 'kanban_review_snapshots', 'kanban_sles',
    'kanban_state_policies', 'kanban_wip_limit_states', 'kanban_wip_limits', 'labels', 'memberships',
    'projects', 'replenishment_decisions', 'saved_views', 'service_relationships', 'team_memberships',
    'users', 'wip_limit_overrides', 'workflow_states', 'workflow_transitions', 'workspaces'
  ]
  LOOP
    EXECUTE format('GRANT SELECT ON TABLE public.%I TO authenticated', table_name);
  END LOOP;
END $$;
