-- Reconcile legacy Supabase-created objects with the Prisma application contract.
DO $$
BEGIN
  CREATE TYPE public."SavedViewVisibility" AS ENUM ('private', 'team', 'workspace');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

ALTER TABLE public.saved_views
  DROP CONSTRAINT IF EXISTS saved_views_visibility_check;
DROP POLICY IF EXISTS curve_saved_views_read ON public.saved_views;
ALTER TABLE public.saved_views
  ALTER COLUMN visibility DROP DEFAULT,
  ALTER COLUMN visibility TYPE public."SavedViewVisibility"
    USING visibility::text::public."SavedViewVisibility",
  ALTER COLUMN visibility SET DEFAULT 'private'::public."SavedViewVisibility";

CREATE POLICY curve_saved_views_read ON public.saved_views
  FOR SELECT TO authenticated
  USING (
    public.curve_has_workspace_access(workspace_id)
    AND (
      owner_id = auth.uid()
      OR visibility::text = 'workspace'
      OR (visibility::text = 'team' AND team_id IS NOT NULL AND public.curve_has_team_access(team_id))
      OR EXISTS (
        SELECT 1
        FROM public.memberships membership
        WHERE membership.workspace_id = saved_views.workspace_id
          AND membership.user_id = auth.uid()
          AND membership.status = 'active'
          AND membership.role = 'admin'
      )
    )
  );

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'issue_blocks_issue_id_fkey'
      AND conrelid = 'public.issue_blocks'::regclass
  ) THEN
    ALTER TABLE public.issue_blocks
      ADD CONSTRAINT issue_blocks_issue_id_fkey
      FOREIGN KEY (issue_id) REFERENCES public.issues(id)
      ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
