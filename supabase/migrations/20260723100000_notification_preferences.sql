CREATE TABLE IF NOT EXISTS public.notification_preferences (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  user_id uuid NOT NULL,
  scope_type text NOT NULL,
  scope_id uuid,
  scope_key text NOT NULL,
  outcome text NOT NULL,
  channel text NOT NULL,
  enabled boolean NOT NULL DEFAULT true,
  created_at timestamp(3) NOT NULL DEFAULT current_timestamp,
  updated_at timestamp(3) NOT NULL DEFAULT current_timestamp,
  CONSTRAINT notification_preferences_pkey PRIMARY KEY (id),
  CONSTRAINT notification_preferences_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT notification_preferences_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS notification_preferences_workspace_id_user_id_scope_key_outcome_channel_key
  ON public.notification_preferences(workspace_id, user_id, scope_key, outcome, channel);
CREATE INDEX IF NOT EXISTS notification_preferences_workspace_id_user_id_enabled_idx
  ON public.notification_preferences(workspace_id, user_id, enabled);
CREATE INDEX IF NOT EXISTS notification_preferences_workspace_id_scope_type_scope_id_idx
  ON public.notification_preferences(workspace_id, scope_type, scope_id);

ALTER TABLE public.notification_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notification_preferences FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.notification_preferences FROM anon;
DROP POLICY IF EXISTS curve_notification_preferences_read ON public.notification_preferences;
CREATE POLICY curve_notification_preferences_read ON public.notification_preferences
  FOR SELECT TO authenticated
  USING (public.curve_has_workspace_access(workspace_id) AND user_id = auth.uid());
DROP POLICY IF EXISTS curve_notification_preferences_server_only ON public.notification_preferences;
CREATE POLICY curve_notification_preferences_server_only ON public.notification_preferences
  FOR ALL TO authenticated USING (false) WITH CHECK (false);
