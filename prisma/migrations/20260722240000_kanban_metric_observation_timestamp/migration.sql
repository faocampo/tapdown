ALTER TABLE "kanban_metric_daily"
  ADD COLUMN IF NOT EXISTS "last_observed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

UPDATE "kanban_metric_daily"
SET "last_observed_at" = "reporting_date"
WHERE "last_observed_at" IS NULL;
