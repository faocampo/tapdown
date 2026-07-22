CREATE TABLE IF NOT EXISTS "notification_preferences" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "workspace_id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  "scope_type" TEXT NOT NULL,
  "scope_id" UUID,
  "scope_key" TEXT NOT NULL,
  "outcome" TEXT NOT NULL,
  "channel" TEXT NOT NULL,
  "enabled" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "notification_preferences_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "notification_preferences_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "notification_preferences_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "notification_preferences_workspace_id_user_id_scope_key_outcome_channel_key"
  ON "notification_preferences"("workspace_id", "user_id", "scope_key", "outcome", "channel");
CREATE INDEX IF NOT EXISTS "notification_preferences_workspace_id_user_id_enabled_idx"
  ON "notification_preferences"("workspace_id", "user_id", "enabled");
CREATE INDEX IF NOT EXISTS "notification_preferences_workspace_id_scope_type_scope_id_idx"
  ON "notification_preferences"("workspace_id", "scope_type", "scope_id");

ALTER TABLE "notification_preferences" ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "curve_notification_preferences_read" ON "notification_preferences";
CREATE POLICY "curve_notification_preferences_read" ON "notification_preferences"
  FOR SELECT TO authenticated
  USING (public.curve_has_workspace_access("workspace_id") AND "user_id" = auth.uid());
DROP POLICY IF EXISTS "curve_notification_preferences_server_only" ON "notification_preferences";
CREATE POLICY "curve_notification_preferences_server_only" ON "notification_preferences"
  FOR ALL TO authenticated USING (false) WITH CHECK (false);
