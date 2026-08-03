CREATE TABLE IF NOT EXISTS public.visual_comparisons (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), workspace_id uuid NOT NULL, before_evidence_id uuid NOT NULL, after_evidence_id uuid NOT NULL, diff_uri text, pixel_difference integer NOT NULL DEFAULT 0, threshold_percent integer NOT NULL DEFAULT 0, accessibility_diff jsonb NOT NULL DEFAULT '{}', outcome text NOT NULL DEFAULT 'needs_review', reviewer_id uuid, reviewed_at timestamptz, created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS visual_comparisons_evidence_idx ON public.visual_comparisons(workspace_id, before_evidence_id, after_evidence_id);
ALTER TABLE public.visual_comparisons ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.visual_comparisons FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS visual_comparisons_tenant_isolation ON public.visual_comparisons;
CREATE POLICY visual_comparisons_tenant_isolation ON public.visual_comparisons USING (workspace_id = public.current_workspace_id()) WITH CHECK (workspace_id = public.current_workspace_id());
