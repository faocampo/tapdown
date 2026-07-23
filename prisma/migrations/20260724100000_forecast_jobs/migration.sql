-- Persist expensive forecast requests so web requests never own unbounded Monte Carlo work.
CREATE TABLE "forecast_jobs" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "actor_id" UUID NOT NULL,
    "team_id" UUID NOT NULL,
    "workflow_id" UUID NOT NULL,
    "class_of_service" "ClassOfService",
    "input" JSONB NOT NULL,
    "input_hash" TEXT NOT NULL,
    "dataset_version" TEXT,
    "status" "JobStatus" NOT NULL DEFAULT 'pending',
    "result" JSONB,
    "error_code" TEXT,
    "error_message" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "started_at" TIMESTAMP(3),
    "completed_at" TIMESTAMP(3),
    "expires_at" TIMESTAMP(3),

    CONSTRAINT "forecast_jobs_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "forecast_jobs_workspace_id_input_hash_key"
  ON "forecast_jobs"("workspace_id", "input_hash");
CREATE INDEX "forecast_jobs_workspace_id_team_id_status_created_at_idx"
  ON "forecast_jobs"("workspace_id", "team_id", "status", "created_at");
CREATE INDEX "forecast_jobs_workspace_id_workflow_id_created_at_idx"
  ON "forecast_jobs"("workspace_id", "workflow_id", "created_at");
