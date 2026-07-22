CREATE TYPE public."DemandItemStatus" AS ENUM ('new','accepted','duplicate','declined','snoozed','deferred');
CREATE TYPE public."TriageDecisionType" AS ENUM ('accepted','duplicate','declined','snoozed','deferred');
CREATE TABLE IF NOT EXISTS public.demand_sources (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), workspace_id uuid NOT NULL, provider text NOT NULL, external_id text, source_url text, payload jsonb NOT NULL, payload_hash text NOT NULL, captured_at timestamptz NOT NULL DEFAULT now(), created_by uuid, UNIQUE(workspace_id, provider, external_id)
);
CREATE TABLE IF NOT EXISTS public.demand_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), workspace_id uuid NOT NULL, team_id uuid, source_id uuid, title text NOT NULL, description text, status public."DemandItemStatus" NOT NULL DEFAULT 'new', class_of_service public."ClassOfService" NOT NULL DEFAULT 'standard', expected_value integer, risk integer, due_date timestamptz, owner_id uuid, project_id uuid, issue_id uuid, canonical_demand_id uuid, rank integer, metadata jsonb NOT NULL DEFAULT '{}', created_by uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.triage_decisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), workspace_id uuid NOT NULL, demand_item_id uuid NOT NULL, decision public."TriageDecisionType" NOT NULL, reason text NOT NULL, canonical_id uuid, target_issue_id uuid, actor_id uuid NOT NULL, decided_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS demand_sources_workspace_captured_idx ON public.demand_sources(workspace_id, captured_at);
CREATE INDEX IF NOT EXISTS demand_items_queue_idx ON public.demand_items(workspace_id, status, class_of_service, rank);
CREATE INDEX IF NOT EXISTS demand_items_team_idx ON public.demand_items(workspace_id, team_id);
CREATE INDEX IF NOT EXISTS demand_items_created_idx ON public.demand_items(workspace_id, created_at);
CREATE INDEX IF NOT EXISTS triage_decisions_item_idx ON public.triage_decisions(workspace_id, demand_item_id, decided_at);
DO $$ DECLARE table_name text; BEGIN
  FOREACH table_name IN ARRAY ARRAY['demand_sources','demand_items','triage_decisions'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', table_name);
    EXECUTE format('DROP POLICY IF EXISTS %I_tenant_isolation ON public.%I', table_name, table_name);
    EXECUTE format('CREATE POLICY %I_tenant_isolation ON public.%I USING (workspace_id = public.current_workspace_id()) WITH CHECK (workspace_id = public.current_workspace_id())', table_name, table_name);
  END LOOP;
END $$;
