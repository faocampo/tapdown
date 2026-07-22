CREATE TABLE IF NOT EXISTS public.agent_provider_connections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), workspace_id uuid NOT NULL, name text NOT NULL,
  provider text NOT NULL, credential_ref text NOT NULL, allowed_scopes jsonb NOT NULL DEFAULT '[]',
  status text NOT NULL DEFAULT 'active', created_by uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(workspace_id, name)
);
CREATE TABLE IF NOT EXISTS public.agent_environments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), workspace_id uuid NOT NULL, name text NOT NULL,
  repository_url text NOT NULL, default_revision text, filesystem_root text NOT NULL, network_policy jsonb NOT NULL DEFAULT '{}', command_policy jsonb NOT NULL DEFAULT '{}', max_runtime_sec integer NOT NULL DEFAULT 3600, max_budget_cents integer NOT NULL DEFAULT 0, status text NOT NULL DEFAULT 'active', created_by uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), UNIQUE(workspace_id, name)
);
CREATE TABLE IF NOT EXISTS public.execution_policies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), workspace_id uuid NOT NULL, name text NOT NULL, version integer NOT NULL DEFAULT 1, is_active boolean NOT NULL DEFAULT false,
  allowed_providers jsonb NOT NULL DEFAULT '[]', allowed_commands jsonb NOT NULL DEFAULT '[]', denied_paths jsonb NOT NULL DEFAULT '[]', approval_classes jsonb NOT NULL DEFAULT '[]', allow_external_network boolean NOT NULL DEFAULT false, allow_pull_request boolean NOT NULL DEFAULT false, allow_merge boolean NOT NULL DEFAULT false, allow_deployment boolean NOT NULL DEFAULT false, max_runtime_sec integer NOT NULL DEFAULT 3600, max_budget_cents integer NOT NULL DEFAULT 0, created_by uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), UNIQUE(workspace_id, name, version)
);
CREATE TYPE public."AgentRunState" AS ENUM ('queued','provisioning','running','awaiting_input','awaiting_approval','completed','failed','cancelled','expired');
CREATE TYPE public."AgentApprovalClass" AS ENUM ('secret_access','external_network','command_elevation','pull_request','merge','deployment','data_mutation','budget_increase');
CREATE TYPE public."AgentApprovalStatus" AS ENUM ('pending','approved','rejected','expired');
CREATE TYPE public."AgentArtifactKind" AS ENUM ('branch','commit','patch','test_result','screenshot','review','failure');
CREATE TABLE IF NOT EXISTS public.agent_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), workspace_id uuid NOT NULL, team_id uuid, issue_id uuid, project_id uuid, provider_connection_id uuid NOT NULL, environment_id uuid NOT NULL, execution_policy_id uuid NOT NULL, state public."AgentRunState" NOT NULL DEFAULT 'queued', accountable_user_id uuid NOT NULL, requested_by uuid NOT NULL, source_revision text NOT NULL, task_packet jsonb NOT NULL, task_packet_hash text NOT NULL, budget_cents integer NOT NULL DEFAULT 0, started_at timestamptz, finished_at timestamptz, failure_reason text, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.agent_run_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), workspace_id uuid NOT NULL, run_id uuid NOT NULL, sequence integer NOT NULL, type text NOT NULL, payload jsonb NOT NULL, actor_id uuid, occurred_at timestamptz NOT NULL DEFAULT now(), UNIQUE(run_id, sequence)
);
CREATE TABLE IF NOT EXISTS public.agent_artifacts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), workspace_id uuid NOT NULL, run_id uuid NOT NULL, kind public."AgentArtifactKind" NOT NULL, uri text NOT NULL, checksum text NOT NULL, metadata jsonb NOT NULL DEFAULT '{}', created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.agent_approvals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), workspace_id uuid NOT NULL, run_id uuid NOT NULL, class public."AgentApprovalClass" NOT NULL, status public."AgentApprovalStatus" NOT NULL DEFAULT 'pending', scope jsonb NOT NULL, requested_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL, decided_at timestamptz, decided_by uuid, reason text
);
CREATE INDEX IF NOT EXISTS agent_runs_queue_idx ON public.agent_runs(workspace_id, state, created_at);
CREATE INDEX IF NOT EXISTS agent_runs_issue_idx ON public.agent_runs(workspace_id, issue_id, created_at);
CREATE INDEX IF NOT EXISTS agent_run_events_order_idx ON public.agent_run_events(workspace_id, run_id, occurred_at);
CREATE INDEX IF NOT EXISTS agent_approvals_pending_idx ON public.agent_approvals(workspace_id, run_id, status);

DO $$ DECLARE table_name text; BEGIN
  FOREACH table_name IN ARRAY ARRAY['agent_provider_connections','agent_environments','execution_policies','agent_runs','agent_run_events','agent_artifacts','agent_approvals'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', table_name);
    EXECUTE format('DROP POLICY IF EXISTS %I_tenant_isolation ON public.%I', table_name, table_name);
    EXECUTE format('CREATE POLICY %I_tenant_isolation ON public.%I USING (workspace_id = public.current_workspace_id()) WITH CHECK (workspace_id = public.current_workspace_id())', table_name, table_name);
  END LOOP;
END $$;
