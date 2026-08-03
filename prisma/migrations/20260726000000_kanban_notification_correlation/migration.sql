-- Preserve the causal chain from a trusted transition through worker-derived notifications.
ALTER TABLE "kanban_notifications" ADD COLUMN IF NOT EXISTS "correlation_id" TEXT;

CREATE INDEX IF NOT EXISTS "kanban_notifications_workspace_id_correlation_id_created_at_idx"
  ON "kanban_notifications"("workspace_id", "correlation_id", "created_at" DESC);
