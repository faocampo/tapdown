CREATE TABLE IF NOT EXISTS public.customers (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), workspace_id uuid NOT NULL, name text NOT NULL, segment text, consent_class text NOT NULL, retention_until timestamptz, created_by uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS public.customer_requests (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), workspace_id uuid NOT NULL, customer_id uuid NOT NULL, title text NOT NULL, quote text, source_system text NOT NULL, source_external_id text, status text NOT NULL DEFAULT 'new', linked_issue_id uuid, linked_project_id uuid, created_by uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS public.evidence (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), workspace_id uuid NOT NULL, customer_id uuid, request_id uuid, kind text NOT NULL, quote text NOT NULL, source_url text, sensitivity text NOT NULL DEFAULT 'internal', extractor_version text, confidence integer, review_status text NOT NULL DEFAULT 'proposed', created_by uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS public.opportunities (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), workspace_id uuid NOT NULL, title text NOT NULL, description text NOT NULL, expected_value integer, evidence_ids jsonb NOT NULL DEFAULT '[]', status text NOT NULL DEFAULT 'proposed', owner_id uuid, created_by uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS customers_retention_idx ON public.customers(workspace_id, consent_class, retention_until);
CREATE INDEX IF NOT EXISTS customer_requests_status_idx ON public.customer_requests(workspace_id, customer_id, status);
CREATE INDEX IF NOT EXISTS customer_requests_source_idx ON public.customer_requests(workspace_id, source_system, source_external_id);
CREATE INDEX IF NOT EXISTS evidence_review_idx ON public.evidence(workspace_id, customer_id, review_status);
CREATE INDEX IF NOT EXISTS opportunities_status_idx ON public.opportunities(workspace_id, status, created_at);
DO $$ DECLARE table_name text; BEGIN
  FOREACH table_name IN ARRAY ARRAY['customers','customer_requests','evidence','opportunities'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', table_name);
    EXECUTE format('DROP POLICY IF EXISTS %I_tenant_isolation ON public.%I', table_name, table_name);
    EXECUTE format('CREATE POLICY %I_tenant_isolation ON public.%I USING (workspace_id = public.current_workspace_id()) WITH CHECK (workspace_id = public.current_workspace_id())', table_name, table_name);
  END LOOP;
END $$;
