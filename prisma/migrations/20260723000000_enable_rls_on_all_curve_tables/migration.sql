-- RLS is a database invariant, not a browser-only convention. The earlier
-- policies are intentionally retained; this migration closes the gap for
-- tables introduced by the agent, architecture, evidence, and reporting
-- domains. Tables without an explicit authenticated policy fail closed.
DO $$
DECLARE
  table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'activities', 'agent_approvals', 'agent_artifacts', 'agent_environments',
    'agent_provider_connections', 'agent_run_events', 'agent_runs',
    'architecture_components', 'architecture_relationships', 'architecture_reviews',
    'architecture_snapshots', 'comments', 'customer_requests', 'customers',
    'demand_items', 'demand_sources', 'dependency_assumptions', 'evidence',
    'execution_policies', 'execution_spans', 'execution_traces', 'external_links',
    'failure_modes', 'forecast_cache', 'idempotency_keys', 'initiatives',
    'integrations', 'issue_architecture_links', 'issue_assignees', 'issue_blocks',
    'issue_flow_runs', 'issue_labels', 'issue_relationships', 'issue_state_transitions',
    'issues', 'kanban_cadence_definitions', 'kanban_class_policies',
    'kanban_decisions', 'kanban_experiments', 'kanban_metric_daily',
    'kanban_notifications', 'kanban_policies', 'kanban_review_sessions',
    'kanban_review_snapshots', 'kanban_sles', 'kanban_state_policies',
    'kanban_wip_limit_states', 'kanban_wip_limits', 'labels', 'memberships',
    'model_results', 'opportunities', 'outbox_events', 'project_decisions',
    'project_milestones', 'project_risks', 'project_updates', 'projects',
    'recovery_plans', 'replenishment_decisions', 'report_approvals',
    'report_deliveries', 'report_sections', 'report_snapshots', 'report_sources',
    'report_templates', 'saved_views', 'service_objectives', 'service_relationships',
    'team_memberships', 'teams', 'threat_findings', 'triage_decisions',
    'ui_annotations', 'ui_evidence', 'users', 'visual_comparisons',
    'webhook_events', 'wip_limit_overrides', 'worker_checkpoints',
    'workflow_states', 'workflow_transitions', 'workflows', 'workspaces'
  ]
  LOOP
    IF to_regclass(format('public.%I', table_name)) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', table_name);
    END IF;
  END LOOP;
END $$;
