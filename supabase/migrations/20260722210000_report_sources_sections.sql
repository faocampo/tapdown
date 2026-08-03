CREATE TABLE IF NOT EXISTS public.report_sections (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), workspace_id uuid NOT NULL, report_id uuid NOT NULL, heading text NOT NULL, body text NOT NULL, position integer NOT NULL, citations jsonb NOT NULL DEFAULT '[]', metrics jsonb NOT NULL DEFAULT '{}', created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS public.report_sources (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), workspace_id uuid NOT NULL, report_id uuid NOT NULL, source_type text NOT NULL, source_id text NOT NULL, source_url text, label text NOT NULL, captured_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS report_sections_order_idx ON public.report_sections(workspace_id, report_id, position);
CREATE INDEX IF NOT EXISTS report_sources_type_idx ON public.report_sources(workspace_id, report_id, source_type);
DO $$ DECLARE table_name text; BEGIN
  FOREACH table_name IN ARRAY ARRAY['report_sections','report_sources'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', table_name);
    EXECUTE format('DROP POLICY IF EXISTS %I_tenant_isolation ON public.%I', table_name, table_name);
    EXECUTE format('CREATE POLICY %I_tenant_isolation ON public.%I USING (workspace_id = public.current_workspace_id()) WITH CHECK (workspace_id = public.current_workspace_id())', table_name, table_name);
  END LOOP;
END $$;
