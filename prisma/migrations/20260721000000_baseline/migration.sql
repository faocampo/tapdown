-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "WorkspaceRole" AS ENUM ('admin', 'manager', 'member');

-- CreateEnum
CREATE TYPE "MembershipStatus" AS ENUM ('invited', 'active', 'suspended');

-- CreateEnum
CREATE TYPE "StateCategory" AS ENUM ('backlog', 'unstarted', 'started', 'completed', 'cancelled');

-- CreateEnum
CREATE TYPE "Priority" AS ENUM ('urgent', 'high', 'medium', 'low', 'none');

-- CreateEnum
CREATE TYPE "ProgressMode" AS ENUM ('manual', 'automatic');

-- CreateEnum
CREATE TYPE "JobStatus" AS ENUM ('pending', 'processing', 'completed', 'failed', 'dead_letter');

-- CreateEnum
CREATE TYPE "KanbanPolicyStatus" AS ENUM ('draft', 'observing', 'enforced', 'retired');

-- CreateEnum
CREATE TYPE "KanbanFlowKind" AS ENUM ('queue', 'active', 'finished');

-- CreateEnum
CREATE TYPE "KanbanLimitScope" AS ENUM ('state', 'state_group', 'workflow', 'class_of_service');

-- CreateEnum
CREATE TYPE "ClassOfService" AS ENUM ('standard', 'fixed_date', 'expedite', 'intangible');

-- CreateEnum
CREATE TYPE "FlowDataQuality" AS ENUM ('exact', 'estimated', 'unavailable');

-- CreateEnum
CREATE TYPE "OutboxStatus" AS ENUM ('pending', 'processing', 'completed', 'dead_letter');

-- CreateEnum
CREATE TYPE "ReplenishmentDecisionType" AS ENUM ('selected', 'deferred', 'rejected');

-- CreateEnum
CREATE TYPE "KanbanReviewType" AS ENUM ('team_kanban', 'replenishment', 'delivery_planning', 'service_delivery', 'operations', 'risk');

-- CreateEnum
CREATE TYPE "KanbanReviewStatus" AS ENUM ('scheduled', 'active', 'completed', 'cancelled');

-- CreateEnum
CREATE TYPE "KanbanExperimentStatus" AS ENUM ('draft', 'running', 'concluded', 'adopted', 'reverted');

-- CreateTable
CREATE TABLE "users" (
    "id" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "display_name" TEXT NOT NULL,
    "avatar_url" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "workspaces" (
    "id" UUID NOT NULL,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "timezone" TEXT NOT NULL DEFAULT 'UTC',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "workspaces_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "memberships" (
    "workspace_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "role" "WorkspaceRole" NOT NULL DEFAULT 'member',
    "status" "MembershipStatus" NOT NULL DEFAULT 'invited',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "memberships_pkey" PRIMARY KEY ("workspace_id","user_id")
);

-- CreateTable
CREATE TABLE "teams" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "workflow_id" UUID,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "color" TEXT NOT NULL,
    "is_archived" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "teams_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "team_memberships" (
    "team_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "role" "WorkspaceRole" NOT NULL DEFAULT 'member',

    CONSTRAINT "team_memberships_pkey" PRIMARY KEY ("team_id","user_id")
);

-- CreateTable
CREATE TABLE "workflows" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,

    CONSTRAINT "workflows_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "workflow_states" (
    "id" UUID NOT NULL,
    "workflow_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "category" "StateCategory" NOT NULL,
    "color" TEXT NOT NULL,

    CONSTRAINT "workflow_states_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "workflow_transitions" (
    "workflow_id" UUID NOT NULL,
    "from_state_id" UUID NOT NULL,
    "to_state_id" UUID NOT NULL,

    CONSTRAINT "workflow_transitions_pkey" PRIMARY KEY ("workflow_id","from_state_id","to_state_id")
);

-- CreateTable
CREATE TABLE "initiatives" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "description" JSONB,
    "state" TEXT NOT NULL,
    "start_date" DATE,
    "target_date" DATE,
    "progress_mode" "ProgressMode" NOT NULL DEFAULT 'automatic',
    "manual_progress" INTEGER,
    "computed_progress" INTEGER NOT NULL DEFAULT 0,
    "version" INTEGER NOT NULL DEFAULT 1,
    "archived_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "initiatives_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "projects" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "team_id" UUID NOT NULL,
    "initiative_id" UUID,
    "workflow_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "description" JSONB,
    "state" TEXT NOT NULL,
    "health" TEXT NOT NULL,
    "start_date" DATE,
    "target_date" DATE,
    "progress_mode" "ProgressMode" NOT NULL DEFAULT 'automatic',
    "manual_progress" INTEGER,
    "computed_progress" INTEGER NOT NULL DEFAULT 0,
    "version" INTEGER NOT NULL DEFAULT 1,
    "archived_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "projects_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "issues" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "team_id" UUID NOT NULL,
    "project_id" UUID,
    "parent_id" UUID,
    "state_id" UUID NOT NULL,
    "creator_id" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "identifier" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" JSONB,
    "search_text" TEXT NOT NULL DEFAULT '',
    "priority" "Priority" NOT NULL DEFAULT 'none',
    "estimate" INTEGER,
    "due_date" DATE,
    "class_of_service" "ClassOfService" NOT NULL DEFAULT 'standard',
    "current_state_entered_at" TIMESTAMP(3),
    "active_flow_run_id" UUID,
    "blocked_from_state_id" UUID,
    "committed_at" TIMESTAMP(3),
    "delivered_at" TIMESTAMP(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "archived_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "issues_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "issue_assignees" (
    "issue_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,

    CONSTRAINT "issue_assignees_pkey" PRIMARY KEY ("issue_id","user_id")
);

-- CreateTable
CREATE TABLE "labels" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "normalized_name" TEXT NOT NULL,
    "color" TEXT NOT NULL,

    CONSTRAINT "labels_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "issue_labels" (
    "issue_id" UUID NOT NULL,
    "label_id" UUID NOT NULL,

    CONSTRAINT "issue_labels_pkey" PRIMARY KEY ("issue_id","label_id")
);

-- CreateTable
CREATE TABLE "comments" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "issue_id" UUID NOT NULL,
    "author_id" UUID NOT NULL,
    "body" JSONB NOT NULL,
    "plaintext" TEXT NOT NULL,
    "mentions" JSONB NOT NULL DEFAULT '[]',
    "edited_at" TIMESTAMP(3),
    "deleted_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "comments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "activities" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "issue_id" UUID,
    "actor_id" UUID NOT NULL,
    "event_type" TEXT NOT NULL,
    "old_value" JSONB,
    "new_value" JSONB,
    "request_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "activities_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "external_links" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "issue_id" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "provider" TEXT,
    "external_id" TEXT,
    "metadata" JSONB NOT NULL DEFAULT '{}',

    CONSTRAINT "external_links_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "saved_views" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "owner_id" UUID NOT NULL,
    "team_id" UUID,
    "name" TEXT NOT NULL,
    "entity_type" TEXT NOT NULL,
    "definition" JSONB NOT NULL,

    CONSTRAINT "saved_views_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "integrations" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "provider" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "encrypted_credential_ref" TEXT NOT NULL,
    "config" JSONB NOT NULL DEFAULT '{}',

    CONSTRAINT "integrations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "webhook_events" (
    "id" UUID NOT NULL,
    "integration_id" UUID NOT NULL,
    "provider_event_id" TEXT NOT NULL,
    "payload_hash" TEXT NOT NULL,
    "status" "JobStatus" NOT NULL DEFAULT 'pending',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "received_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processed_at" TIMESTAMP(3),

    CONSTRAINT "webhook_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "idempotency_keys" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "actor_id" UUID NOT NULL,
    "key_hash" TEXT NOT NULL,
    "payload_hash" TEXT NOT NULL,
    "response" JSONB NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "idempotency_keys_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "kanban_policies" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "workflow_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "status" "KanbanPolicyStatus" NOT NULL DEFAULT 'draft',
    "unit_of_value_name" TEXT NOT NULL DEFAULT 'Issue',
    "unit_of_value_description" TEXT,
    "commitment_state_id" UUID,
    "delivery_state_id" UUID,
    "working_agreement" TEXT NOT NULL DEFAULT '',
    "created_by" UUID NOT NULL,
    "published_by" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "published_at" TIMESTAMP(3),
    "effective_at" TIMESTAMP(3),

    CONSTRAINT "kanban_policies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "kanban_state_policies" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "policy_id" UUID NOT NULL,
    "state_id" UUID NOT NULL,
    "flow_kind" "KanbanFlowKind" NOT NULL,
    "entry_policy" TEXT NOT NULL DEFAULT '',
    "exit_policy" TEXT NOT NULL DEFAULT '',
    "pull_policy" TEXT NOT NULL DEFAULT '',
    "blocking_policy" TEXT NOT NULL DEFAULT '',
    "completion_policy" TEXT NOT NULL DEFAULT '',

    CONSTRAINT "kanban_state_policies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "kanban_wip_limits" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "policy_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "max_items" INTEGER NOT NULL,
    "scope" "KanbanLimitScope" NOT NULL,
    "class_of_service" "ClassOfService",
    "allow_override" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "kanban_wip_limits_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "kanban_wip_limit_states" (
    "workspace_id" UUID NOT NULL,
    "limit_id" UUID NOT NULL,
    "state_id" UUID NOT NULL,

    CONSTRAINT "kanban_wip_limit_states_pkey" PRIMARY KEY ("limit_id","state_id")
);

-- CreateTable
CREATE TABLE "kanban_sles" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "policy_id" UUID NOT NULL,
    "class_of_service" "ClassOfService",
    "target_probability" INTEGER NOT NULL,
    "target_seconds" INTEGER NOT NULL,

    CONSTRAINT "kanban_sles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "kanban_class_policies" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "policy_id" UUID NOT NULL,
    "key" "ClassOfService" NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "color" TEXT NOT NULL,
    "is_enabled" BOOLEAN NOT NULL DEFAULT true,
    "manager_only" BOOLEAN NOT NULL DEFAULT false,
    "requires_due_date" BOOLEAN NOT NULL DEFAULT false,
    "inactivity_threshold_seconds" INTEGER,

    CONSTRAINT "kanban_class_policies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "issue_flow_runs" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "issue_id" UUID NOT NULL,
    "team_id" UUID NOT NULL,
    "workflow_id" UUID NOT NULL,
    "policy_id" UUID NOT NULL,
    "sequence" INTEGER NOT NULL,
    "committed_at" TIMESTAMP(3) NOT NULL,
    "delivered_at" TIMESTAMP(3),
    "cancelled_at" TIMESTAMP(3),
    "is_rework" BOOLEAN NOT NULL DEFAULT false,
    "cycle_time_seconds" INTEGER,
    "blocked_time_seconds" INTEGER NOT NULL DEFAULT 0,
    "class_of_service" "ClassOfService" NOT NULL,
    "data_quality" "FlowDataQuality" NOT NULL DEFAULT 'exact',
    "demand_classification" TEXT,
    "exit_reason" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "issue_flow_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "issue_state_transitions" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "issue_id" UUID NOT NULL,
    "flow_run_id" UUID,
    "from_state_id" UUID NOT NULL,
    "to_state_id" UUID NOT NULL,
    "actor_id" UUID NOT NULL,
    "occurred_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reason" TEXT,
    "expected_version" INTEGER NOT NULL,
    "request_id" TEXT NOT NULL,
    "wip_override" BOOLEAN NOT NULL DEFAULT false,
    "data_quality" "FlowDataQuality" NOT NULL DEFAULT 'exact',

    CONSTRAINT "issue_state_transitions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "wip_limit_overrides" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "limit_id" UUID NOT NULL,
    "issue_id" UUID NOT NULL,
    "actor_id" UUID NOT NULL,
    "reason" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolved_at" TIMESTAMP(3),
    "expires_at" TIMESTAMP(3),

    CONSTRAINT "wip_limit_overrides_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "kanban_metric_daily" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "team_id" UUID NOT NULL,
    "workflow_id" UUID NOT NULL,
    "reporting_date" DATE NOT NULL,
    "state_id" UUID,
    "class_of_service" "ClassOfService",
    "end_of_day_wip" INTEGER NOT NULL DEFAULT 0,
    "arrivals" INTEGER NOT NULL DEFAULT 0,
    "commitments" INTEGER NOT NULL DEFAULT 0,
    "deliveries" INTEGER NOT NULL DEFAULT 0,
    "cancellations" INTEGER NOT NULL DEFAULT 0,
    "blocked_items" INTEGER NOT NULL DEFAULT 0,
    "accumulated_blocked_seconds" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "kanban_metric_daily_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "outbox_events" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "event_type" TEXT NOT NULL,
    "aggregate_type" TEXT NOT NULL,
    "aggregate_id" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "status" "OutboxStatus" NOT NULL DEFAULT 'pending',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "leased_until" TIMESTAMP(3),
    "available_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processed_at" TIMESTAMP(3),
    "last_error" TEXT,
    "deduplication_key" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "outbox_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "issue_blocks" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "issue_id" UUID NOT NULL,
    "category" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "owner_id" UUID,
    "started_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expected_resolution_at" TIMESTAMP(3),
    "escalation_at" TIMESTAMP(3),
    "resolved_at" TIMESTAMP(3),
    "resolution" TEXT,
    "blocking_issue_id" UUID,
    "external_url" TEXT,

    CONSTRAINT "issue_blocks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "issue_relationships" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "source_id" UUID NOT NULL,
    "target_id" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "issue_relationships_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "replenishment_decisions" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "team_id" UUID NOT NULL,
    "workflow_id" UUID NOT NULL,
    "issue_id" UUID NOT NULL,
    "decision" "ReplenishmentDecisionType" NOT NULL,
    "rank" INTEGER,
    "reason" TEXT,
    "actor_id" UUID NOT NULL,
    "decided_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "replenishment_decisions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "kanban_cadence_definitions" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "team_id" UUID,
    "workflow_id" UUID,
    "type" "KanbanReviewType" NOT NULL,
    "name" TEXT NOT NULL,
    "frequency" TEXT NOT NULL,
    "next_review_at" TIMESTAMP(3) NOT NULL,
    "required_metrics" JSONB NOT NULL DEFAULT '[]',
    "saved_filters" JSONB NOT NULL DEFAULT '{}',
    "default_agenda" JSONB NOT NULL DEFAULT '[]',
    "facilitator_id" UUID NOT NULL,
    "participant_ids" JSONB NOT NULL DEFAULT '[]',
    "slack_channel_id" TEXT,
    "reminder_lead_seconds" INTEGER NOT NULL DEFAULT 3600,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "kanban_cadence_definitions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "kanban_review_sessions" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "cadence_id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "scheduled_at" TIMESTAMP(3) NOT NULL,
    "started_at" TIMESTAMP(3),
    "completed_at" TIMESTAMP(3),
    "status" "KanbanReviewStatus" NOT NULL DEFAULT 'scheduled',
    "agenda_notes" JSONB NOT NULL DEFAULT '[]',
    "facilitator_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "kanban_review_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "kanban_review_snapshots" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "review_id" UUID NOT NULL,
    "dataset_version" TEXT NOT NULL,
    "metrics" JSONB NOT NULL,
    "filters" JSONB NOT NULL,
    "frozen_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "kanban_review_snapshots_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "kanban_decisions" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "review_id" UUID NOT NULL,
    "text" TEXT NOT NULL,
    "owner_id" UUID NOT NULL,
    "due_at" TIMESTAMP(3),
    "completed_at" TIMESTAMP(3),
    "links" JSONB NOT NULL DEFAULT '[]',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "kanban_decisions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "kanban_experiments" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "workflow_id" UUID NOT NULL,
    "linked_policy_id" UUID,
    "title" TEXT NOT NULL,
    "problem_statement" TEXT NOT NULL,
    "hypothesis" TEXT NOT NULL,
    "baseline_start" DATE NOT NULL,
    "baseline_end" DATE NOT NULL,
    "baseline_metrics" JSONB NOT NULL,
    "proposed_change" JSONB NOT NULL,
    "target_result" TEXT NOT NULL,
    "start_date" DATE NOT NULL,
    "review_date" DATE NOT NULL,
    "owner_id" UUID NOT NULL,
    "status" "KanbanExperimentStatus" NOT NULL DEFAULT 'draft',
    "result_snapshot" JSONB,
    "conclusion" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "kanban_experiments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "forecast_cache" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "team_id" UUID NOT NULL,
    "workflow_id" UUID NOT NULL,
    "class_of_service" "ClassOfService",
    "dataset_version" TEXT NOT NULL,
    "input_hash" TEXT NOT NULL,
    "result" JSONB NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "forecast_cache_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "service_relationships" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "upstream_workflow_id" UUID NOT NULL,
    "downstream_workflow_id" UUID NOT NULL,
    "handoff_policy" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "service_relationships_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "kanban_notifications" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "team_id" UUID,
    "issue_id" UUID,
    "recipient_id" UUID,
    "type" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "action_url" TEXT,
    "deduplication_key" TEXT NOT NULL,
    "read_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "kanban_notifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "worker_checkpoints" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "cursor" JSONB NOT NULL,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "worker_checkpoints_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE UNIQUE INDEX "workspaces_slug_key" ON "workspaces"("slug");

-- CreateIndex
CREATE INDEX "memberships_user_id_status_idx" ON "memberships"("user_id", "status");

-- CreateIndex
CREATE INDEX "teams_workspace_id_is_archived_idx" ON "teams"("workspace_id", "is_archived");

-- CreateIndex
CREATE UNIQUE INDEX "teams_workspace_id_key_key" ON "teams"("workspace_id", "key");

-- CreateIndex
CREATE UNIQUE INDEX "workflows_workspace_id_name_key" ON "workflows"("workspace_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "workflow_states_workflow_id_name_key" ON "workflow_states"("workflow_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "workflow_states_workflow_id_position_key" ON "workflow_states"("workflow_id", "position");

-- CreateIndex
CREATE INDEX "initiatives_workspace_id_state_target_date_idx" ON "initiatives"("workspace_id", "state", "target_date");

-- CreateIndex
CREATE INDEX "projects_workspace_id_state_target_date_idx" ON "projects"("workspace_id", "state", "target_date");

-- CreateIndex
CREATE INDEX "projects_team_id_state_idx" ON "projects"("team_id", "state");

-- CreateIndex
CREATE INDEX "issues_workspace_id_state_id_idx" ON "issues"("workspace_id", "state_id");

-- CreateIndex
CREATE INDEX "issues_team_id_state_id_updated_at_idx" ON "issues"("team_id", "state_id", "updated_at" DESC);

-- CreateIndex
CREATE INDEX "issues_project_id_state_id_idx" ON "issues"("project_id", "state_id");

-- CreateIndex
CREATE INDEX "issues_workspace_id_due_date_idx" ON "issues"("workspace_id", "due_date");

-- CreateIndex
CREATE UNIQUE INDEX "issues_workspace_id_identifier_key" ON "issues"("workspace_id", "identifier");

-- CreateIndex
CREATE UNIQUE INDEX "issues_team_id_number_key" ON "issues"("team_id", "number");

-- CreateIndex
CREATE INDEX "issue_assignees_user_id_issue_id_idx" ON "issue_assignees"("user_id", "issue_id");

-- CreateIndex
CREATE UNIQUE INDEX "labels_workspace_id_normalized_name_key" ON "labels"("workspace_id", "normalized_name");

-- CreateIndex
CREATE INDEX "comments_workspace_id_issue_id_created_at_idx" ON "comments"("workspace_id", "issue_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "activities_workspace_id_created_at_idx" ON "activities"("workspace_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "activities_issue_id_created_at_idx" ON "activities"("issue_id", "created_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "external_links_workspace_id_provider_external_id_key" ON "external_links"("workspace_id", "provider", "external_id");

-- CreateIndex
CREATE INDEX "saved_views_workspace_id_owner_id_idx" ON "saved_views"("workspace_id", "owner_id");

-- CreateIndex
CREATE UNIQUE INDEX "integrations_workspace_id_provider_key" ON "integrations"("workspace_id", "provider");

-- CreateIndex
CREATE INDEX "webhook_events_status_received_at_idx" ON "webhook_events"("status", "received_at");

-- CreateIndex
CREATE UNIQUE INDEX "webhook_events_integration_id_provider_event_id_key" ON "webhook_events"("integration_id", "provider_event_id");

-- CreateIndex
CREATE UNIQUE INDEX "idempotency_keys_workspace_id_actor_id_key_hash_key" ON "idempotency_keys"("workspace_id", "actor_id", "key_hash");

-- CreateIndex
CREATE INDEX "kanban_policies_workspace_id_workflow_id_status_idx" ON "kanban_policies"("workspace_id", "workflow_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "kanban_policies_workflow_id_version_key" ON "kanban_policies"("workflow_id", "version");

-- CreateIndex
CREATE INDEX "kanban_state_policies_workspace_id_state_id_idx" ON "kanban_state_policies"("workspace_id", "state_id");

-- CreateIndex
CREATE UNIQUE INDEX "kanban_state_policies_policy_id_state_id_key" ON "kanban_state_policies"("policy_id", "state_id");

-- CreateIndex
CREATE INDEX "kanban_wip_limits_workspace_id_policy_id_scope_idx" ON "kanban_wip_limits"("workspace_id", "policy_id", "scope");

-- CreateIndex
CREATE INDEX "kanban_wip_limit_states_workspace_id_state_id_idx" ON "kanban_wip_limit_states"("workspace_id", "state_id");

-- CreateIndex
CREATE INDEX "kanban_sles_workspace_id_policy_id_idx" ON "kanban_sles"("workspace_id", "policy_id");

-- CreateIndex
CREATE UNIQUE INDEX "kanban_sles_policy_id_class_of_service_key" ON "kanban_sles"("policy_id", "class_of_service");

-- CreateIndex
CREATE INDEX "kanban_class_policies_workspace_id_policy_id_idx" ON "kanban_class_policies"("workspace_id", "policy_id");

-- CreateIndex
CREATE UNIQUE INDEX "kanban_class_policies_policy_id_key_key" ON "kanban_class_policies"("policy_id", "key");

-- CreateIndex
CREATE INDEX "issue_flow_runs_workspace_id_team_id_workflow_id_committed__idx" ON "issue_flow_runs"("workspace_id", "team_id", "workflow_id", "committed_at");

-- CreateIndex
CREATE INDEX "issue_flow_runs_team_id_workflow_id_delivered_at_idx" ON "issue_flow_runs"("team_id", "workflow_id", "delivered_at");

-- CreateIndex
CREATE UNIQUE INDEX "issue_flow_runs_issue_id_sequence_key" ON "issue_flow_runs"("issue_id", "sequence");

-- CreateIndex
CREATE INDEX "issue_state_transitions_issue_id_occurred_at_idx" ON "issue_state_transitions"("issue_id", "occurred_at");

-- CreateIndex
CREATE INDEX "issue_state_transitions_workspace_id_occurred_at_idx" ON "issue_state_transitions"("workspace_id", "occurred_at");

-- CreateIndex
CREATE UNIQUE INDEX "issue_state_transitions_workspace_id_request_id_key" ON "issue_state_transitions"("workspace_id", "request_id");

-- CreateIndex
CREATE INDEX "wip_limit_overrides_workspace_id_limit_id_resolved_at_idx" ON "wip_limit_overrides"("workspace_id", "limit_id", "resolved_at");

-- CreateIndex
CREATE INDEX "wip_limit_overrides_issue_id_created_at_idx" ON "wip_limit_overrides"("issue_id", "created_at");

-- CreateIndex
CREATE INDEX "kanban_metric_daily_workspace_id_team_id_workflow_id_report_idx" ON "kanban_metric_daily"("workspace_id", "team_id", "workflow_id", "reporting_date");

-- CreateIndex
CREATE UNIQUE INDEX "kanban_metric_daily_workspace_id_team_id_workflow_id_report_key" ON "kanban_metric_daily"("workspace_id", "team_id", "workflow_id", "reporting_date", "state_id", "class_of_service");

-- CreateIndex
CREATE UNIQUE INDEX "outbox_events_deduplication_key_key" ON "outbox_events"("deduplication_key");

-- CreateIndex
CREATE INDEX "outbox_events_status_available_at_idx" ON "outbox_events"("status", "available_at");

-- CreateIndex
CREATE INDEX "outbox_events_workspace_id_created_at_idx" ON "outbox_events"("workspace_id", "created_at");

-- CreateIndex
CREATE INDEX "issue_blocks_workspace_id_issue_id_resolved_at_idx" ON "issue_blocks"("workspace_id", "issue_id", "resolved_at");

-- CreateIndex
CREATE INDEX "issue_blocks_workspace_id_escalation_at_idx" ON "issue_blocks"("workspace_id", "escalation_at");

-- CreateIndex
CREATE INDEX "issue_relationships_workspace_id_source_id_idx" ON "issue_relationships"("workspace_id", "source_id");

-- CreateIndex
CREATE INDEX "issue_relationships_workspace_id_target_id_idx" ON "issue_relationships"("workspace_id", "target_id");

-- CreateIndex
CREATE UNIQUE INDEX "issue_relationships_source_id_target_id_type_key" ON "issue_relationships"("source_id", "target_id", "type");

-- CreateIndex
CREATE INDEX "replenishment_decisions_workspace_id_team_id_workflow_id_de_idx" ON "replenishment_decisions"("workspace_id", "team_id", "workflow_id", "decision", "rank");

-- CreateIndex
CREATE INDEX "replenishment_decisions_issue_id_decided_at_idx" ON "replenishment_decisions"("issue_id", "decided_at");

-- CreateIndex
CREATE INDEX "kanban_cadence_definitions_workspace_id_next_review_at_idx" ON "kanban_cadence_definitions"("workspace_id", "next_review_at");

-- CreateIndex
CREATE INDEX "kanban_review_sessions_workspace_id_scheduled_at_status_idx" ON "kanban_review_sessions"("workspace_id", "scheduled_at", "status");

-- CreateIndex
CREATE INDEX "kanban_review_snapshots_workspace_id_frozen_at_idx" ON "kanban_review_snapshots"("workspace_id", "frozen_at");

-- CreateIndex
CREATE UNIQUE INDEX "kanban_review_snapshots_review_id_key" ON "kanban_review_snapshots"("review_id");

-- CreateIndex
CREATE INDEX "kanban_decisions_workspace_id_review_id_idx" ON "kanban_decisions"("workspace_id", "review_id");

-- CreateIndex
CREATE INDEX "kanban_decisions_owner_id_due_at_idx" ON "kanban_decisions"("owner_id", "due_at");

-- CreateIndex
CREATE INDEX "kanban_experiments_workspace_id_workflow_id_status_idx" ON "kanban_experiments"("workspace_id", "workflow_id", "status");

-- CreateIndex
CREATE INDEX "forecast_cache_workspace_id_team_id_workflow_id_dataset_ver_idx" ON "forecast_cache"("workspace_id", "team_id", "workflow_id", "dataset_version");

-- CreateIndex
CREATE UNIQUE INDEX "forecast_cache_workspace_id_input_hash_key" ON "forecast_cache"("workspace_id", "input_hash");

-- CreateIndex
CREATE INDEX "service_relationships_workspace_id_upstream_workflow_id_idx" ON "service_relationships"("workspace_id", "upstream_workflow_id");

-- CreateIndex
CREATE UNIQUE INDEX "service_relationships_upstream_workflow_id_downstream_workf_key" ON "service_relationships"("upstream_workflow_id", "downstream_workflow_id");

-- CreateIndex
CREATE UNIQUE INDEX "kanban_notifications_deduplication_key_key" ON "kanban_notifications"("deduplication_key");

-- CreateIndex
CREATE INDEX "kanban_notifications_workspace_id_recipient_id_read_at_crea_idx" ON "kanban_notifications"("workspace_id", "recipient_id", "read_at", "created_at" DESC);

-- CreateIndex
CREATE INDEX "kanban_notifications_workspace_id_team_id_type_created_at_idx" ON "kanban_notifications"("workspace_id", "team_id", "type", "created_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "worker_checkpoints_workspace_id_key_key" ON "worker_checkpoints"("workspace_id", "key");

-- AddForeignKey
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "teams" ADD CONSTRAINT "teams_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "teams" ADD CONSTRAINT "teams_workflow_id_fkey" FOREIGN KEY ("workflow_id") REFERENCES "workflows"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "team_memberships" ADD CONSTRAINT "team_memberships_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "team_memberships" ADD CONSTRAINT "team_memberships_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "workflows" ADD CONSTRAINT "workflows_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "workflow_states" ADD CONSTRAINT "workflow_states_workflow_id_fkey" FOREIGN KEY ("workflow_id") REFERENCES "workflows"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "workflow_transitions" ADD CONSTRAINT "workflow_transitions_from_state_id_fkey" FOREIGN KEY ("from_state_id") REFERENCES "workflow_states"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "workflow_transitions" ADD CONSTRAINT "workflow_transitions_to_state_id_fkey" FOREIGN KEY ("to_state_id") REFERENCES "workflow_states"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "initiatives" ADD CONSTRAINT "initiatives_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "projects" ADD CONSTRAINT "projects_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "projects" ADD CONSTRAINT "projects_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "projects" ADD CONSTRAINT "projects_initiative_id_fkey" FOREIGN KEY ("initiative_id") REFERENCES "initiatives"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "projects" ADD CONSTRAINT "projects_workflow_id_fkey" FOREIGN KEY ("workflow_id") REFERENCES "workflows"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "issues" ADD CONSTRAINT "issues_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "issues" ADD CONSTRAINT "issues_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "issues" ADD CONSTRAINT "issues_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "issues" ADD CONSTRAINT "issues_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "issues"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "issues" ADD CONSTRAINT "issues_state_id_fkey" FOREIGN KEY ("state_id") REFERENCES "workflow_states"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "issues" ADD CONSTRAINT "issues_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "issue_assignees" ADD CONSTRAINT "issue_assignees_issue_id_fkey" FOREIGN KEY ("issue_id") REFERENCES "issues"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "issue_assignees" ADD CONSTRAINT "issue_assignees_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "labels" ADD CONSTRAINT "labels_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "issue_labels" ADD CONSTRAINT "issue_labels_issue_id_fkey" FOREIGN KEY ("issue_id") REFERENCES "issues"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "issue_labels" ADD CONSTRAINT "issue_labels_label_id_fkey" FOREIGN KEY ("label_id") REFERENCES "labels"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "comments" ADD CONSTRAINT "comments_issue_id_fkey" FOREIGN KEY ("issue_id") REFERENCES "issues"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "comments" ADD CONSTRAINT "comments_author_id_fkey" FOREIGN KEY ("author_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "activities" ADD CONSTRAINT "activities_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "activities" ADD CONSTRAINT "activities_issue_id_fkey" FOREIGN KEY ("issue_id") REFERENCES "issues"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "external_links" ADD CONSTRAINT "external_links_issue_id_fkey" FOREIGN KEY ("issue_id") REFERENCES "issues"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "saved_views" ADD CONSTRAINT "saved_views_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "integrations" ADD CONSTRAINT "integrations_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "webhook_events" ADD CONSTRAINT "webhook_events_integration_id_fkey" FOREIGN KEY ("integration_id") REFERENCES "integrations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "kanban_policies" ADD CONSTRAINT "kanban_policies_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "kanban_policies" ADD CONSTRAINT "kanban_policies_workflow_id_fkey" FOREIGN KEY ("workflow_id") REFERENCES "workflows"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "kanban_state_policies" ADD CONSTRAINT "kanban_state_policies_policy_id_fkey" FOREIGN KEY ("policy_id") REFERENCES "kanban_policies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "kanban_state_policies" ADD CONSTRAINT "kanban_state_policies_state_id_fkey" FOREIGN KEY ("state_id") REFERENCES "workflow_states"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "kanban_wip_limits" ADD CONSTRAINT "kanban_wip_limits_policy_id_fkey" FOREIGN KEY ("policy_id") REFERENCES "kanban_policies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "kanban_wip_limit_states" ADD CONSTRAINT "kanban_wip_limit_states_limit_id_fkey" FOREIGN KEY ("limit_id") REFERENCES "kanban_wip_limits"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "kanban_wip_limit_states" ADD CONSTRAINT "kanban_wip_limit_states_state_id_fkey" FOREIGN KEY ("state_id") REFERENCES "workflow_states"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "kanban_sles" ADD CONSTRAINT "kanban_sles_policy_id_fkey" FOREIGN KEY ("policy_id") REFERENCES "kanban_policies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "kanban_class_policies" ADD CONSTRAINT "kanban_class_policies_policy_id_fkey" FOREIGN KEY ("policy_id") REFERENCES "kanban_policies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "issue_flow_runs" ADD CONSTRAINT "issue_flow_runs_issue_id_fkey" FOREIGN KEY ("issue_id") REFERENCES "issues"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "issue_flow_runs" ADD CONSTRAINT "issue_flow_runs_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "issue_flow_runs" ADD CONSTRAINT "issue_flow_runs_workflow_id_fkey" FOREIGN KEY ("workflow_id") REFERENCES "workflows"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "issue_flow_runs" ADD CONSTRAINT "issue_flow_runs_policy_id_fkey" FOREIGN KEY ("policy_id") REFERENCES "kanban_policies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "issue_state_transitions" ADD CONSTRAINT "issue_state_transitions_issue_id_fkey" FOREIGN KEY ("issue_id") REFERENCES "issues"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "issue_state_transitions" ADD CONSTRAINT "issue_state_transitions_flow_run_id_fkey" FOREIGN KEY ("flow_run_id") REFERENCES "issue_flow_runs"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "issue_state_transitions" ADD CONSTRAINT "issue_state_transitions_from_state_id_fkey" FOREIGN KEY ("from_state_id") REFERENCES "workflow_states"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "issue_state_transitions" ADD CONSTRAINT "issue_state_transitions_to_state_id_fkey" FOREIGN KEY ("to_state_id") REFERENCES "workflow_states"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "wip_limit_overrides" ADD CONSTRAINT "wip_limit_overrides_limit_id_fkey" FOREIGN KEY ("limit_id") REFERENCES "kanban_wip_limits"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "wip_limit_overrides" ADD CONSTRAINT "wip_limit_overrides_issue_id_fkey" FOREIGN KEY ("issue_id") REFERENCES "issues"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "kanban_metric_daily" ADD CONSTRAINT "kanban_metric_daily_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE CASCADE;
