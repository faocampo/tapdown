CREATE TABLE IF NOT EXISTS public.issue_architecture_links (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), workspace_id uuid NOT NULL, issue_id uuid NOT NULL, snapshot_id uuid NOT NULL, component_key text NOT NULL, relation text NOT NULL, created_by uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(issue_id, snapshot_id, component_key, relation));
CREATE INDEX IF NOT EXISTS issue_architecture_links_issue_idx ON public.issue_architecture_links(workspace_id, issue_id);
ALTER TABLE public.issue_architecture_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.issue_architecture_links FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS issue_architecture_links_tenant_isolation ON public.issue_architecture_links;
CREATE POLICY issue_architecture_links_tenant_isolation ON public.issue_architecture_links USING (workspace_id = public.current_workspace_id()) WITH CHECK (workspace_id = public.current_workspace_id());
