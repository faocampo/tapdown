ALTER TABLE "issues" ADD COLUMN "replenishment_rank" INTEGER;
UPDATE "issues" AS i
SET "replenishment_rank" = d."rank"
FROM "demand_items" AS d
WHERE d."issue_id" = i."id"
  AND d."status" = 'accepted'
  AND d."rank" IS NOT NULL;
CREATE INDEX "issues_team_id_archived_at_replenishment_rank_idx" ON "issues"("team_id", "archived_at", "replenishment_rank");
