CREATE TYPE "ActionUndoStatus" AS ENUM ('pending', 'processing', 'consumed', 'expired');

CREATE TABLE "action_undos" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "actor_id" UUID NOT NULL,
    "action_id" TEXT NOT NULL,
    "command_key" TEXT NOT NULL,
    "resource_id" TEXT,
    "resource_team_id" TEXT,
    "compensation_action" TEXT NOT NULL,
    "compensation_input" JSONB NOT NULL,
    "status" "ActionUndoStatus" NOT NULL DEFAULT 'pending',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "consumed_at" TIMESTAMP(3),

    CONSTRAINT "action_undos_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "action_undos_workspace_id_actor_id_status_expires_at_idx"
  ON "action_undos"("workspace_id", "actor_id", "status", "expires_at");
CREATE INDEX "action_undos_workspace_id_resource_id_created_at_idx"
  ON "action_undos"("workspace_id", "resource_id", "created_at");
CREATE UNIQUE INDEX "action_undos_workspace_id_actor_id_command_key_key"
  ON "action_undos"("workspace_id", "actor_id", "command_key");
