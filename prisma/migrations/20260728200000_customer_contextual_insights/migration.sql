-- Complete the customer-evidence contract with explicit provenance, retention,
-- review metadata, typed contextual links, and manager-only database access.

ALTER TABLE public.customers
  ADD COLUMN IF NOT EXISTS retention_class text NOT NULL DEFAULT 'standard';

ALTER TABLE public.customer_requests
  ADD COLUMN IF NOT EXISTS sensitivity text NOT NULL DEFAULT 'internal',
  ADD COLUMN IF NOT EXISTS retention_until timestamptz,
  ADD COLUMN IF NOT EXISTS value_score integer,
  ADD COLUMN IF NOT EXISTS risk_score integer;

ALTER TABLE public.evidence
  ADD COLUMN IF NOT EXISTS source_system text NOT NULL DEFAULT 'manual',
  ADD COLUMN IF NOT EXISTS source_external_id text,
  ADD COLUMN IF NOT EXISTS retention_until timestamptz,
  ADD COLUMN IF NOT EXISTS model_version text,
  ADD COLUMN IF NOT EXISTS prompt_reference text,
  ADD COLUMN IF NOT EXISTS input_references jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS reviewed_by uuid,
  ADD COLUMN IF NOT EXISTS reviewed_at timestamptz,
  ADD COLUMN IF NOT EXISTS review_reason text,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

ALTER TABLE public.opportunities
  ADD COLUMN IF NOT EXISTS theme_key text,
  ADD COLUMN IF NOT EXISTS dataset_version text,
  ADD COLUMN IF NOT EXISTS model_version text,
  ADD COLUMN IF NOT EXISTS extractor_version text,
  ADD COLUMN IF NOT EXISTS prompt_reference text,
  ADD COLUMN IF NOT EXISTS input_references jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS confidence integer,
  ADD COLUMN IF NOT EXISTS review_status text NOT NULL DEFAULT 'proposed',
  ADD COLUMN IF NOT EXISTS reviewed_by uuid,
  ADD COLUMN IF NOT EXISTS reviewed_at timestamptz,
  ADD COLUMN IF NOT EXISTS review_reason text,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

UPDATE public.opportunities
SET
  theme_key = COALESCE(theme_key, 'legacy-' || id::text),
  dataset_version = COALESCE(dataset_version, 'legacy-' || id::text),
  model_version = COALESCE(model_version, 'legacy')
WHERE theme_key IS NULL OR dataset_version IS NULL OR model_version IS NULL;

ALTER TABLE public.opportunities
  ALTER COLUMN theme_key SET NOT NULL,
  ALTER COLUMN theme_key SET DEFAULT 'legacy',
  ALTER COLUMN dataset_version SET NOT NULL,
  ALTER COLUMN dataset_version SET DEFAULT 'legacy',
  ALTER COLUMN model_version SET NOT NULL,
  ALTER COLUMN model_version SET DEFAULT 'legacy';

CREATE TABLE IF NOT EXISTS public.evidence_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  evidence_id uuid NOT NULL,
  target_type text NOT NULL,
  target_id uuid NOT NULL,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT evidence_links_evidence_target_key UNIQUE (evidence_id, target_type, target_id)
);

CREATE INDEX IF NOT EXISTS customers_privacy_retention_idx
  ON public.customers(workspace_id, consent_class, retention_class, retention_until);
CREATE INDEX IF NOT EXISTS customer_requests_privacy_value_idx
  ON public.customer_requests(workspace_id, sensitivity, retention_until, value_score, risk_score);
CREATE INDEX IF NOT EXISTS evidence_source_identity_idx
  ON public.evidence(workspace_id, source_system, source_external_id);
CREATE INDEX IF NOT EXISTS evidence_privacy_retention_idx
  ON public.evidence(workspace_id, sensitivity, retention_until);
CREATE UNIQUE INDEX IF NOT EXISTS opportunities_dataset_theme_key
  ON public.opportunities(workspace_id, dataset_version, model_version, theme_key);
CREATE INDEX IF NOT EXISTS opportunities_review_status_updated_idx
  ON public.opportunities(workspace_id, review_status, updated_at);
CREATE INDEX IF NOT EXISTS evidence_links_target_idx
  ON public.evidence_links(workspace_id, target_type, target_id);
CREATE INDEX IF NOT EXISTS evidence_links_evidence_idx
  ON public.evidence_links(workspace_id, evidence_id);

CREATE OR REPLACE FUNCTION public.curve_can_manage_customer_evidence(target_workspace_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.memberships m
    WHERE m.workspace_id = target_workspace_id
      AND m.user_id = public.current_actor_id()
      AND m.status::text = 'active'
      AND m.role::text IN ('manager', 'admin')
  )
  OR EXISTS (
    SELECT 1
    FROM public.team_memberships tm
    JOIN public.teams t ON t.id = tm.team_id
    JOIN public.memberships m
      ON m.workspace_id = t.workspace_id
      AND m.user_id = tm.user_id
      AND m.status::text = 'active'
    WHERE t.workspace_id = target_workspace_id
      AND tm.user_id = public.current_actor_id()
      AND tm.role::text = 'manager'
  );
$$;

REVOKE ALL ON FUNCTION public.curve_can_manage_customer_evidence(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.curve_can_manage_customer_evidence(uuid) TO authenticated, service_role;

DO $$
DECLARE
  role_name text;
  policy_suffix text;
BEGIN
  FOREACH role_name IN ARRAY ARRAY['curve_web', 'curve_worker', 'curve-web', 'curve-worker'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role_name) THEN
      EXECUTE format('grant execute on function public.curve_can_manage_customer_evidence(uuid) to %I', role_name);
      EXECUTE format('grant select, insert, update, delete on table public.evidence_links to %I', role_name);
      policy_suffix := regexp_replace(role_name, '[^a-zA-Z0-9]+', '_', 'g') || '_' || substr(md5(role_name), 1, 8);
      EXECUTE format('drop policy if exists curve_runtime_%s on public.customers', policy_suffix);
      EXECUTE format('drop policy if exists curve_runtime_%s on public.customer_requests', policy_suffix);
      EXECUTE format('drop policy if exists curve_runtime_%s on public.evidence', policy_suffix);
      EXECUTE format('drop policy if exists curve_runtime_%s on public.opportunities', policy_suffix);
    END IF;
  END LOOP;
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.evidence_links TO authenticated;
REVOKE ALL ON TABLE public.evidence_links FROM anon;

DO $$
DECLARE
  table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'customers', 'customer_requests', 'evidence', 'opportunities', 'evidence_links'
  ] LOOP
    EXECUTE format('alter table public.%I enable row level security', table_name);
    EXECUTE format('alter table public.%I force row level security', table_name);
    EXECUTE format('drop policy if exists %I_tenant_isolation on public.%I', table_name, table_name);
    EXECUTE format('drop policy if exists curve_workspace_read on public.%I', table_name);
    EXECUTE format('drop policy if exists %I_manager_access on public.%I', table_name, table_name);
    EXECUTE format(
      'create policy %I_manager_access on public.%I for all using (public.curve_can_manage_customer_evidence(workspace_id)) with check (public.curve_can_manage_customer_evidence(workspace_id))',
      table_name,
      table_name
    );
  END LOOP;
END $$;
