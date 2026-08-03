ALTER TABLE public.issues ADD COLUMN replenishment_rank INTEGER;
UPDATE public.issues AS i
SET replenishment_rank = d.rank
FROM public.demand_items AS d
WHERE d.issue_id = i.id
  AND d.status = 'accepted'
  AND d.rank IS NOT NULL;
CREATE INDEX issues_team_id_archived_at_replenishment_rank_idx ON public.issues(team_id, archived_at, replenishment_rank);
