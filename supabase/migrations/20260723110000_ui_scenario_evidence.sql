ALTER TABLE public.ui_evidence
  ADD COLUMN IF NOT EXISTS scenario_key text,
  ADD COLUMN IF NOT EXISTS test_run_id text,
  ADD COLUMN IF NOT EXISTS console_errors jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS network_failures jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS accessibility_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS sensitive_data_class text NOT NULL DEFAULT 'internal';

CREATE INDEX IF NOT EXISTS ui_evidence_workspace_scenario_run_idx
  ON public.ui_evidence(workspace_id, scenario_key, test_run_id);
