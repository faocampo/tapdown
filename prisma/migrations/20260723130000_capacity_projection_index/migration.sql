CREATE INDEX "issues_team_id_flow_capacity_idx"
ON "issues"("team_id", "archived_at", "committed_at", "delivered_at", "state_id", "class_of_service");
