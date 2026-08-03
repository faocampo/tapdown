-- P0.0-D: scope-bound idempotency, bounded asynchronous jobs, and durable quotas.
-- Forward-fix rollback: disable callers first, then add a corrective migration.
-- Retained idempotency/job rows are operational evidence and must not be dropped.

DO $$
BEGIN
  CREATE TYPE public."IdempotencyState" AS ENUM ('pending', 'completed', 'failed');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

ALTER TYPE public."JobStatus" ADD VALUE IF NOT EXISTS 'cancelled';

ALTER TABLE public.idempotency_keys
  ADD COLUMN IF NOT EXISTS action text NOT NULL DEFAULT 'legacy',
  ADD COLUMN IF NOT EXISTS resource_id text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS scope_payload_hash text,
  ADD COLUMN IF NOT EXISTS response_status integer NOT NULL DEFAULT 200,
  ADD COLUMN IF NOT EXISTS state public."IdempotencyState" NOT NULL DEFAULT 'completed',
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS completed_at timestamptz DEFAULT now();

ALTER TABLE public.idempotency_keys
  DROP CONSTRAINT IF EXISTS idempotency_keys_workspace_id_actor_id_key_hash_key;

-- Preserve every historical row while making a previously workspace-scoped
-- collision safe for the new global raw-key binding. The first active row
-- retains its replay key; colliding evidence receives a deterministic legacy
-- digest and remains queryable for audit/retention purposes.
WITH ranked_keys AS (
  SELECT id,
         row_number() OVER (
           PARTITION BY key_hash
           ORDER BY expires_at DESC, workspace_id, actor_id, id
         ) AS collision_rank
  FROM public.idempotency_keys
)
UPDATE public.idempotency_keys AS keys
SET key_hash =
  md5(concat_ws(':', 'legacy-collision', keys.workspace_id, keys.actor_id, keys.id, keys.key_hash))
  || md5(concat_ws(':', 'legacy-collision-v2', keys.workspace_id, keys.actor_id, keys.id, keys.key_hash))
FROM ranked_keys
WHERE ranked_keys.id = keys.id
  AND ranked_keys.collision_rank > 1;

CREATE UNIQUE INDEX IF NOT EXISTS idempotency_keys_key_hash_key
  ON public.idempotency_keys (key_hash);
CREATE INDEX IF NOT EXISTS idempotency_keys_workspace_actor_expiry_idx
  ON public.idempotency_keys (workspace_id, actor_id, expires_at);

ALTER TABLE public.idempotency_keys
  DROP CONSTRAINT IF EXISTS idempotency_keys_response_status_check;
ALTER TABLE public.idempotency_keys
  ADD CONSTRAINT idempotency_keys_response_status_check
  CHECK (response_status BETWEEN 100 AND 599);
ALTER TABLE public.idempotency_keys
  DROP CONSTRAINT IF EXISTS idempotency_keys_scope_payload_hash_check;
ALTER TABLE public.idempotency_keys
  ADD CONSTRAINT idempotency_keys_scope_payload_hash_check
  CHECK (scope_payload_hash IS NULL OR scope_payload_hash ~ '^[a-f0-9]{64}$');

CREATE OR REPLACE FUNCTION public.curve_normalize_idempotency_envelope()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  parts text[];
BEGIN
  IF NEW.key_hash LIKE 'ci1:%' THEN
    parts := string_to_array(NEW.key_hash, ':');
    IF array_length(parts, 1) <> 8
      OR parts[2] !~ '^[a-f0-9]{64}$'
      OR parts[7] !~ '^[a-f0-9]{64}$'
      OR parts[8] !~ '^[0-9]{3}$' THEN
      RAISE EXCEPTION 'Invalid idempotency command envelope' USING ERRCODE = '22023';
    END IF;
    NEW.key_hash := parts[2];
    NEW.actor_id := parts[3]::uuid;
    NEW.workspace_id := parts[4]::uuid;
    NEW.action := convert_from(decode(parts[5], 'hex'), 'UTF8');
    NEW.resource_id := convert_from(decode(parts[6], 'hex'), 'UTF8');
    NEW.scope_payload_hash := parts[7];
    NEW.response_status := parts[8]::integer;
    NEW.state := 'completed';
    NEW.completed_at := COALESCE(NEW.completed_at, now());
  END IF;
  RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS curve_normalize_idempotency_envelope_trigger
  ON public.idempotency_keys;
CREATE TRIGGER curve_normalize_idempotency_envelope_trigger
BEFORE INSERT ON public.idempotency_keys
FOR EACH ROW EXECUTE FUNCTION public.curve_normalize_idempotency_envelope();

REVOKE ALL ON FUNCTION public.curve_normalize_idempotency_envelope() FROM PUBLIC, anon, authenticated;

CREATE TABLE IF NOT EXISTS public.audit_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  actor_id uuid NOT NULL REFERENCES public.users(id),
  action text NOT NULL,
  resource_type text NOT NULL,
  resource_id text NOT NULL,
  request_id text NOT NULL,
  outcome text NOT NULL DEFAULT 'succeeded',
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS audit_events_workspace_created_idx
  ON public.audit_events (workspace_id, created_at DESC);
CREATE INDEX IF NOT EXISTS audit_events_workspace_resource_created_idx
  ON public.audit_events (workspace_id, resource_type, resource_id, created_at DESC);
ALTER TABLE public.audit_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_events FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS curve_audit_events_read ON public.audit_events;
CREATE POLICY curve_audit_events_read ON public.audit_events
  FOR SELECT TO authenticated
  USING (
    public.curve_has_workspace_access(workspace_id)
    AND EXISTS (
      SELECT 1
      FROM public.memberships
      WHERE memberships.workspace_id = audit_events.workspace_id
        AND memberships.user_id = auth.uid()
        AND memberships.status = 'active'
        AND memberships.role = 'admin'
    )
  );
REVOKE ALL ON TABLE public.audit_events FROM PUBLIC, anon;
GRANT SELECT, INSERT ON TABLE public.audit_events TO authenticated;

CREATE OR REPLACE FUNCTION public.curve_reject_audit_mutation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  RAISE EXCEPTION 'Audit events are append-only' USING ERRCODE = '55000';
END
$$;
DROP TRIGGER IF EXISTS curve_audit_events_append_only_trigger ON public.audit_events;
CREATE TRIGGER curve_audit_events_append_only_trigger
BEFORE UPDATE OR DELETE ON public.audit_events
FOR EACH ROW EXECUTE FUNCTION public.curve_reject_audit_mutation();
REVOKE ALL ON FUNCTION public.curve_reject_audit_mutation() FROM PUBLIC, anon, authenticated;

ALTER TABLE public.forecast_jobs
  ADD COLUMN IF NOT EXISTS operation_budget integer NOT NULL DEFAULT 10000000,
  ADD COLUMN IF NOT EXISTS completed_operations integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS checkpoint jsonb,
  ADD COLUMN IF NOT EXISTS heartbeat_at timestamptz,
  ADD COLUMN IF NOT EXISTS cancel_requested_at timestamptz;

ALTER TABLE public.forecast_jobs
  DROP CONSTRAINT IF EXISTS forecast_jobs_operation_budget_check;
ALTER TABLE public.forecast_jobs
  ADD CONSTRAINT forecast_jobs_operation_budget_check
  CHECK (operation_budget BETWEEN 1 AND 100000000);
ALTER TABLE public.forecast_jobs
  DROP CONSTRAINT IF EXISTS forecast_jobs_completed_operations_check;
ALTER TABLE public.forecast_jobs
  ADD CONSTRAINT forecast_jobs_completed_operations_check
  CHECK (completed_operations BETWEEN 0 AND operation_budget);

CREATE TABLE IF NOT EXISTS public.import_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  actor_id uuid NOT NULL REFERENCES public.users(id),
  provider text NOT NULL,
  input jsonb NOT NULL,
  input_hash text NOT NULL,
  status public."JobStatus" NOT NULL DEFAULT 'pending',
  result jsonb,
  error_code text,
  error_message text,
  attempts integer NOT NULL DEFAULT 0,
  item_budget integer NOT NULL DEFAULT 10000 CHECK (item_budget BETWEEN 1 AND 10000),
  processed_items integer NOT NULL DEFAULT 0 CHECK (processed_items BETWEEN 0 AND 10000),
  checkpoint jsonb,
  heartbeat_at timestamptz,
  cancel_requested_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz,
  completed_at timestamptz,
  expires_at timestamptz,
  CONSTRAINT import_jobs_workspace_input_hash_key UNIQUE (workspace_id, input_hash)
);

CREATE INDEX IF NOT EXISTS import_jobs_workspace_provider_status_created_idx
  ON public.import_jobs (workspace_id, provider, status, created_at);
ALTER TABLE public.import_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.import_jobs FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS curve_import_jobs_read ON public.import_jobs;
CREATE POLICY curve_import_jobs_read ON public.import_jobs
  FOR SELECT TO authenticated
  USING (public.curve_has_workspace_access(workspace_id) AND actor_id = auth.uid());
DROP POLICY IF EXISTS curve_import_jobs_write ON public.import_jobs;
CREATE POLICY curve_import_jobs_write ON public.import_jobs
  FOR ALL TO authenticated
  USING (public.curve_has_workspace_access(workspace_id) AND actor_id = auth.uid())
  WITH CHECK (public.curve_has_workspace_access(workspace_id) AND actor_id = auth.uid());
REVOKE ALL ON TABLE public.import_jobs FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE ON TABLE public.import_jobs TO authenticated;

CREATE TABLE IF NOT EXISTS public.request_quota_buckets (
  scope_kind text NOT NULL CHECK (scope_kind IN ('user', 'workspace', 'integration')),
  scope_hash text NOT NULL,
  window_started_at timestamptz NOT NULL,
  count integer NOT NULL CHECK (count > 0),
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (scope_kind, scope_hash, window_started_at)
);
CREATE INDEX IF NOT EXISTS request_quota_buckets_expiry_idx
  ON public.request_quota_buckets (expires_at);
ALTER TABLE public.request_quota_buckets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.request_quota_buckets FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.request_quota_buckets FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.consume_request_quota(
  p_scope_kind text,
  p_scope_hash text,
  p_limit integer,
  p_window_seconds integer
)
RETURNS TABLE(allowed boolean, remaining integer, retry_after_seconds integer)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  bucket_start timestamptz;
  bucket_count integer;
BEGIN
  IF p_scope_kind NOT IN ('user', 'workspace', 'integration')
    OR p_scope_hash !~ '^[a-f0-9]{64}$'
    OR p_limit < 1
    OR p_window_seconds < 1
    OR p_window_seconds > 86400 THEN
    RAISE EXCEPTION 'Invalid quota arguments' USING ERRCODE = '22023';
  END IF;
  bucket_start := to_timestamp(
    floor(extract(epoch FROM clock_timestamp()) / p_window_seconds) * p_window_seconds
  );
  INSERT INTO public.request_quota_buckets (
    scope_kind, scope_hash, window_started_at, count, expires_at
  )
  VALUES (
    p_scope_kind, p_scope_hash, bucket_start, 1,
    bucket_start + make_interval(secs => p_window_seconds * 2)
  )
  ON CONFLICT (scope_kind, scope_hash, window_started_at)
  DO UPDATE SET count = request_quota_buckets.count + 1
  RETURNING count INTO bucket_count;

  RETURN QUERY SELECT
    bucket_count <= p_limit,
    greatest(0, p_limit - bucket_count),
    greatest(1, ceil(extract(epoch FROM (
      bucket_start + make_interval(secs => p_window_seconds) - clock_timestamp()
    )))::integer);
END
$$;

REVOKE ALL ON FUNCTION public.consume_request_quota(text, text, integer, integer)
  FROM PUBLIC, anon, authenticated;

DO $$
DECLARE
  role_name text;
  policy_suffix text;
BEGIN
  FOREACH role_name IN ARRAY ARRAY['curve_web', 'curve_worker', 'curve-web', 'curve-worker'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role_name) THEN
      EXECUTE format(
        'GRANT EXECUTE ON FUNCTION public.consume_request_quota(text, text, integer, integer) TO %I',
        role_name
      );
      EXECUTE format('GRANT SELECT, INSERT, UPDATE ON TABLE public.import_jobs TO %I', role_name);
      EXECUTE format('GRANT SELECT, INSERT ON TABLE public.audit_events TO %I', role_name);
      policy_suffix := regexp_replace(role_name, '[^a-zA-Z0-9]+', '_', 'g') || '_' || substr(md5(role_name), 1, 8);
      EXECUTE format('DROP POLICY IF EXISTS curve_runtime_import_jobs_%s ON public.import_jobs', policy_suffix);
      EXECUTE format(
        'CREATE POLICY curve_runtime_import_jobs_%s ON public.import_jobs FOR ALL TO %I USING (workspace_id = public.current_workspace_id()) WITH CHECK (workspace_id = public.current_workspace_id())',
        policy_suffix,
        role_name
      );
      EXECUTE format('DROP POLICY IF EXISTS curve_runtime_audit_events_%s ON public.audit_events', policy_suffix);
      EXECUTE format(
        'CREATE POLICY curve_runtime_audit_events_%s ON public.audit_events FOR SELECT TO %I USING (workspace_id = public.current_workspace_id())',
        policy_suffix,
        role_name
      );
      EXECUTE format('DROP POLICY IF EXISTS curve_runtime_audit_events_insert_%s ON public.audit_events', policy_suffix);
      EXECUTE format(
        'CREATE POLICY curve_runtime_audit_events_insert_%s ON public.audit_events FOR INSERT TO %I WITH CHECK (workspace_id = public.current_workspace_id())',
        policy_suffix,
        role_name
      );
    END IF;
  END LOOP;
END $$;

COMMENT ON TABLE public.request_quota_buckets IS
  'Hashed durable quota counters; contains no raw user, workspace, IP, or integration identifiers.';
