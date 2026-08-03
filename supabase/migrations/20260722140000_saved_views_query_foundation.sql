ALTER TABLE public.saved_views
  ADD COLUMN IF NOT EXISTS visibility text NOT NULL DEFAULT 'private',
  ADD COLUMN IF NOT EXISTS is_favorite boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS context text,
  ADD COLUMN IF NOT EXISTS version integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

ALTER TABLE public.saved_views
  DROP CONSTRAINT IF EXISTS saved_views_visibility_check;
ALTER TABLE public.saved_views
  ADD CONSTRAINT saved_views_visibility_check CHECK (visibility IN ('private', 'team', 'workspace'));

CREATE INDEX IF NOT EXISTS saved_views_workspace_owner_entity_idx
  ON public.saved_views (workspace_id, owner_id, entity_type);
CREATE INDEX IF NOT EXISTS saved_views_workspace_team_visibility_idx
  ON public.saved_views (workspace_id, team_id, visibility);

ALTER TABLE public.saved_views ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS saved_views_tenant_isolation ON public.saved_views;
CREATE POLICY saved_views_tenant_isolation ON public.saved_views
  USING (workspace_id = public.current_workspace_id())
  WITH CHECK (workspace_id = public.current_workspace_id());
