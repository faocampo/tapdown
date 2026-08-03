-- Replace broad workspace reads for objects that carry owner, recipient, or
-- team scope. Browser reads must follow the same visibility rules as the API.
CREATE OR REPLACE FUNCTION public.curve_has_team_access(target_team_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.team_memberships tm
    JOIN public.teams t ON t.id = tm.team_id
    WHERE tm.team_id = target_team_id
      AND tm.user_id = auth.uid()
      AND t.workspace_id IN (SELECT workspace_id FROM public.memberships WHERE user_id = auth.uid() AND status = 'active')
  )
  OR EXISTS (
    SELECT 1
    FROM public.memberships m
    JOIN public.teams t ON t.workspace_id = m.workspace_id
    WHERE m.user_id = auth.uid()
      AND m.status = 'active'
      AND m.role = 'admin'
      AND t.id = target_team_id
  );
$$;

REVOKE ALL ON FUNCTION public.curve_has_team_access(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.curve_has_team_access(uuid) TO authenticated;

DROP POLICY IF EXISTS curve_workspace_read ON public.saved_views;
DROP POLICY IF EXISTS curve_saved_views_read ON public.saved_views;
CREATE POLICY curve_saved_views_read ON public.saved_views
  FOR SELECT TO authenticated
  USING (
    public.curve_has_workspace_access(workspace_id)
    AND (
      owner_id = auth.uid()
      OR visibility::text = 'workspace'
      OR (visibility::text = 'team' AND team_id IS NOT NULL AND public.curve_has_team_access(team_id))
      OR EXISTS (SELECT 1 FROM public.memberships m WHERE m.workspace_id = saved_views.workspace_id AND m.user_id = auth.uid() AND m.status = 'active' AND m.role = 'admin')
    )
  );
DROP POLICY IF EXISTS curve_workspace_read ON public.kanban_notifications;
DROP POLICY IF EXISTS curve_kanban_notifications_read ON public.kanban_notifications;
CREATE POLICY curve_kanban_notifications_read ON public.kanban_notifications
  FOR SELECT TO authenticated
  USING (
    public.curve_has_workspace_access(workspace_id)
    AND (
      recipient_id = auth.uid()
      OR (recipient_id IS NULL AND (team_id IS NULL OR public.curve_has_team_access(team_id)))
    )
  );

DROP POLICY IF EXISTS curve_workspace_read ON public.forecast_cache;
DROP POLICY IF EXISTS curve_forecast_cache_read ON public.forecast_cache;
CREATE POLICY curve_forecast_cache_read ON public.forecast_cache
  FOR SELECT TO authenticated
  USING (public.curve_has_workspace_access(workspace_id) AND public.curve_has_team_access(team_id));

DROP POLICY IF EXISTS curve_workspace_read ON public.kanban_review_sessions;
DROP POLICY IF EXISTS curve_review_sessions_read ON public.kanban_review_sessions;
CREATE POLICY curve_review_sessions_read ON public.kanban_review_sessions
  FOR SELECT TO authenticated
  USING (
    public.curve_has_workspace_access(workspace_id)
    AND EXISTS (
      SELECT 1 FROM public.kanban_cadence_definitions c
      WHERE c.id = kanban_review_sessions.cadence_id
        AND (c.team_id IS NULL OR public.curve_has_team_access(c.team_id))
    )
  );

DROP POLICY IF EXISTS curve_workspace_read ON public.kanban_review_snapshots;
DROP POLICY IF EXISTS curve_review_snapshots_read ON public.kanban_review_snapshots;
CREATE POLICY curve_review_snapshots_read ON public.kanban_review_snapshots
  FOR SELECT TO authenticated
  USING (
    public.curve_has_workspace_access(workspace_id)
    AND EXISTS (
      SELECT 1
      FROM public.kanban_review_sessions r
      JOIN public.kanban_cadence_definitions c ON c.id = r.cadence_id
      WHERE r.id = kanban_review_snapshots.review_id
        AND (c.team_id IS NULL OR public.curve_has_team_access(c.team_id))
    )
  );

DROP POLICY IF EXISTS curve_workspace_read ON public.report_snapshots;
DROP POLICY IF EXISTS curve_report_snapshots_read ON public.report_snapshots;
CREATE POLICY curve_report_snapshots_read ON public.report_snapshots
  FOR SELECT TO authenticated
  USING (
    public.curve_has_workspace_access(workspace_id)
    AND (created_by = auth.uid() OR team_id IS NULL OR public.curve_has_team_access(team_id))
  );
