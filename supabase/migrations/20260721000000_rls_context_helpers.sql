-- RLS context helpers must exist before any policy migration references them.
-- The active workspace is issued by the authenticated server session in app_metadata;
-- invalid or absent claims resolve to NULL and therefore match no tenant policy.
CREATE OR REPLACE FUNCTION public.current_workspace_id()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
  SELECT CASE
    WHEN (auth.jwt() -> 'app_metadata' ->> 'workspace_id') ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-5][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$'
      THEN (auth.jwt() -> 'app_metadata' ->> 'workspace_id')::uuid
    ELSE NULL
  END;
$$;

REVOKE ALL ON FUNCTION public.current_workspace_id() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.current_workspace_id() TO authenticated, service_role;
