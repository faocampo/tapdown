ALTER TABLE "ui_evidence"
  ADD COLUMN IF NOT EXISTS "scenario_key" TEXT,
  ADD COLUMN IF NOT EXISTS "test_run_id" TEXT,
  ADD COLUMN IF NOT EXISTS "console_errors" JSONB NOT NULL DEFAULT '[]',
  ADD COLUMN IF NOT EXISTS "network_failures" JSONB NOT NULL DEFAULT '[]',
  ADD COLUMN IF NOT EXISTS "accessibility_snapshot" JSONB NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS "sensitive_data_class" TEXT NOT NULL DEFAULT 'internal';

CREATE INDEX IF NOT EXISTS "ui_evidence_workspace_id_scenario_key_test_run_id_idx"
  ON "ui_evidence"("workspace_id", "scenario_key", "test_run_id");
