ALTER TABLE public.kanban_metric_daily
  ADD COLUMN IF NOT EXISTS last_observed_at timestamptz NOT NULL DEFAULT now();

UPDATE public.kanban_metric_daily
SET last_observed_at = reporting_date
WHERE last_observed_at IS NULL;

CREATE INDEX IF NOT EXISTS kanban_metric_daily_observation_order
  ON public.kanban_metric_daily (workspace_id, team_id, workflow_id, reporting_date, last_observed_at DESC);
