ALTER TABLE "integrations"
  ADD COLUMN "owner_id" UUID,
  ADD COLUMN "scopes" JSONB NOT NULL DEFAULT '[]',
  ADD COLUMN "last_success_at" TIMESTAMP(3),
  ADD COLUMN "last_failure_at" TIMESTAMP(3),
  ADD COLUMN "last_error_class" TEXT,
  ADD COLUMN "cursor" TEXT,
  ADD COLUMN "secret_rotation_due_at" TIMESTAMP(3);

ALTER TABLE "webhook_events"
  ADD COLUMN "workspace_id" UUID,
  ADD COLUMN "normalized_payload" JSONB,
  ADD COLUMN "verification_result" TEXT NOT NULL DEFAULT 'verified',
  ADD COLUMN "verified_at" TIMESTAMP(3),
  ADD COLUMN "failure_class" TEXT,
  ADD COLUMN "error_message" TEXT;

UPDATE "webhook_events" AS event
SET "workspace_id" = integration."workspace_id"
FROM "integrations" AS integration
WHERE integration."id" = event."integration_id";

ALTER TABLE "webhook_events"
  ALTER COLUMN "workspace_id" SET NOT NULL;

CREATE INDEX "integrations_workspace_id_status_provider_idx"
  ON "integrations"("workspace_id", "status", "provider");
CREATE INDEX "webhook_events_workspace_id_status_received_at_idx"
  ON "webhook_events"("workspace_id", "status", "received_at");
