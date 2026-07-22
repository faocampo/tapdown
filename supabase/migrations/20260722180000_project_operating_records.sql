CREATE TABLE IF NOT EXISTS public.project_milestones (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), workspace_id uuid NOT NULL, project_id uuid NOT NULL, name text NOT NULL, status text NOT NULL DEFAULT 'planned', target_date date, completed_at timestamptz, owner_id uuid, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS public.project_risks (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), workspace_id uuid NOT NULL, project_id uuid NOT NULL, title text NOT NULL, description text NOT NULL, severity text NOT NULL, status text NOT NULL DEFAULT 'open', owner_id uuid, due_at timestamptz, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS public.project_decisions (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), workspace_id uuid NOT NULL, project_id uuid NOT NULL, text text NOT NULL, outcome text, owner_id uuid, decided_at timestamptz, created_by uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS public.project_updates (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), workspace_id uuid NOT NULL, project_id uuid NOT NULL, source_snapshot jsonb NOT NULL, health text NOT NULL, change_summary text NOT NULL, confidence integer NOT NULL, decisions_needed jsonb NOT NULL DEFAULT '[]', owner_ids jsonb NOT NULL DEFAULT '[]', follow_up_at timestamptz, created_by uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS project_milestones_scope_idx ON public.project_milestones(workspace_id, project_id, target_date);
CREATE INDEX IF NOT EXISTS project_risks_scope_idx ON public.project_risks(workspace_id, project_id, status);
CREATE INDEX IF NOT EXISTS project_decisions_scope_idx ON public.project_decisions(workspace_id, project_id, decided_at);
CREATE INDEX IF NOT EXISTS project_updates_scope_idx ON public.project_updates(workspace_id, project_id, created_at);
DO $$ DECLARE table_name text; BEGIN
  FOREACH table_name IN ARRAY ARRAY['project_milestones','project_risks','project_decisions','project_updates'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', table_name);
    EXECUTE format('DROP POLICY IF EXISTS %I_tenant_isolation ON public.%I', table_name, table_name);
    EXECUTE format('CREATE POLICY %I_tenant_isolation ON public.%I USING (workspace_id = public.current_workspace_id()) WITH CHECK (workspace_id = public.current_workspace_id())', table_name, table_name);
  END LOOP;
END $$;
