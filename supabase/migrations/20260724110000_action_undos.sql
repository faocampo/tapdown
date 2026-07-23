CREATE TYPE public."ActionUndoStatus" AS ENUM ('pending', 'processing', 'consumed', 'expired');

CREATE TABLE IF NOT EXISTS public.action_undos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  action_id text NOT NULL,
  command_key text NOT NULL,
  resource_id text,
  resource_team_id text,
  compensation_action text NOT NULL,
  compensation_input jsonb NOT NULL,
  status public."ActionUndoStatus" NOT NULL DEFAULT 'pending',
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz
);

CREATE INDEX IF NOT EXISTS action_undos_workspace_actor_status_expires_idx
  ON public.action_undos (workspace_id, actor_id, status, expires_at);
CREATE INDEX IF NOT EXISTS action_undos_workspace_resource_created_idx
  ON public.action_undos (workspace_id, resource_id, created_at);
CREATE UNIQUE INDEX IF NOT EXISTS action_undos_workspace_actor_command_key_idx
  ON public.action_undos (workspace_id, actor_id, command_key);

ALTER TABLE public.action_undos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.action_undos FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS curve_action_undos_read ON public.action_undos;
CREATE POLICY curve_action_undos_read ON public.action_undos
  FOR SELECT TO authenticated
  USING (public.curve_has_workspace_access(workspace_id) AND actor_id = auth.uid());
DROP POLICY IF EXISTS curve_action_undos_write ON public.action_undos;
CREATE POLICY curve_action_undos_write ON public.action_undos
  FOR INSERT TO authenticated
  WITH CHECK (public.curve_has_workspace_access(workspace_id) AND actor_id = auth.uid());
DROP POLICY IF EXISTS curve_action_undos_update ON public.action_undos;
CREATE POLICY curve_action_undos_update ON public.action_undos
  FOR UPDATE TO authenticated
  USING (public.curve_has_workspace_access(workspace_id) AND actor_id = auth.uid())
  WITH CHECK (public.curve_has_workspace_access(workspace_id) AND actor_id = auth.uid());
REVOKE ALL ON TABLE public.action_undos FROM anon;
