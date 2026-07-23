ALTER TABLE "demand_items" ADD COLUMN "snooze_until" TIMESTAMPTZ;
ALTER TABLE "triage_decisions" ADD COLUMN "snooze_until" TIMESTAMPTZ;
CREATE INDEX "demand_items_workspace_id_status_snooze_until_idx" ON "demand_items"("workspace_id", "status", "snooze_until");
