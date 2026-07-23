-- Persist expensive forecast requests so web requests never own unbounded Monte Carlo work.
CREATE TABLE IF NOT EXISTS public.forecast_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  team_id uuid NOT NULL,
  workflow_id uuid NOT NULL,
  class_of_service public."ClassOfService",
  input jsonb NOT NULL,
  input_hash text NOT NULL,
  dataset_version text,
  status public."JobStatus" NOT NULL DEFAULT 'pending',
  result jsonb,
  error_code text,
  error_message text,
  attempts integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz,
  completed_at timestamptz,
  expires_at timestamptz,
  CONSTRAINT forecast_jobs_workspace_id_input_hash_key UNIQUE (workspace_id, input_hash)
);

CREATE INDEX IF NOT EXISTS forecast_jobs_workspace_team_status_created_idx
  ON public.forecast_jobs (workspace_id, team_id, status, created_at);
CREATE INDEX IF NOT EXISTS forecast_jobs_workspace_workflow_created_idx
  ON public.forecast_jobs (workspace_id, workflow_id, created_at);

ALTER TABLE public.forecast_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.forecast_jobs FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS curve_forecast_jobs_read ON public.forecast_jobs;
CREATE POLICY curve_forecast_jobs_read ON public.forecast_jobs
  FOR SELECT TO authenticated
  USING (public.curve_has_workspace_access(workspace_id) AND public.curve_has_team_access(team_id));
DROP POLICY IF EXISTS curve_forecast_jobs_write ON public.forecast_jobs;
CREATE POLICY curve_forecast_jobs_write ON public.forecast_jobs
  FOR INSERT TO authenticated
  WITH CHECK (public.curve_has_workspace_access(workspace_id) AND public.curve_has_team_access(team_id));
REVOKE ALL ON TABLE public.forecast_jobs FROM anon;
