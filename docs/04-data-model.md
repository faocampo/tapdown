# Data model

## Entity map

```mermaid
erDiagram
  WORKSPACE ||--o{ MEMBERSHIP : has
  USER ||--o{ MEMBERSHIP : joins
  WORKSPACE ||--o{ TEAM : owns
  TEAM ||--o{ WORKFLOW : uses
  WORKSPACE ||--o{ INITIATIVE : owns
  INITIATIVE ||--o{ PROJECT : groups
  TEAM ||--o{ PROJECT : owns
  PROJECT ||--o{ ISSUE : contains
  TEAM ||--o{ ISSUE : owns
  ISSUE ||--o{ ISSUE : parent
  ISSUE ||--o{ COMMENT : has
  ISSUE ||--o{ ISSUE_ASSIGNEE : assigns
  ISSUE ||--o{ ACTIVITY : emits
  WORKSPACE ||--o{ INTEGRATION : connects
  WORKFLOW ||--o{ KANBAN_POLICY : versions
  KANBAN_POLICY ||--o{ KANBAN_WIP_LIMIT : controls
  ISSUE ||--o{ ISSUE_FLOW_RUN : traverses
  ISSUE_FLOW_RUN ||--o{ ISSUE_STATE_TRANSITION : records
  TEAM ||--o{ KANBAN_METRIC_DAILY : aggregates
  KANBAN_REVIEW_SESSION ||--|| KANBAN_REVIEW_SNAPSHOT : freezes
```

## Tables and essential columns

| Table | Essential columns |
| --- | --- |
| `users` | `id` (auth user UUID), `email`, `display_name`, `avatar_url`, timestamps |
| `workspaces` | `id`, `slug`, `name`, timestamps |
| `memberships` | `workspace_id`, `user_id`, `role`, `status`, unique `(workspace_id,user_id)` |
| `teams` | `id`, `workspace_id`, `key`, `name`, `workflow_id`, `is_archived`; unique `(workspace_id,key)` |
| `team_memberships` | `team_id`, `user_id`, `role` |
| `workflows` / `workflow_states` / `workflow_transitions` | workspace ownership; state `name`, `position`, `category`, `color`; transition composite uniqueness |
| `initiatives` | `id`, `workspace_id`, `name`, `description`, owners, `state`, dates, `progress_mode`, `manual_progress`, `computed_progress` |
| `projects` | initiative/team/workspace FKs, same scheduling/progress fields, `workflow_id`, health/status |
| `issues` | `id`, `workspace_id`, `team_id`, `project_id?`, `parent_id?`, `number`, `identifier`, title/description, `state_id`, priority, estimate, date fields, creator, timestamps, archive metadata |
| `issue_assignees`, `issue_labels`, `project_labels` | composite PKs plus workspace-consistency constraints through service layer/trigger |
| `comments` | `id`, issue/workspace/author FKs, rich text JSON, mention metadata, edited/deleted timestamps |
| `attachments`, `external_links`, `gitlab_links` | owner entity, storage key/URL, metadata, external source IDs, unique source identity |
| `saved_views` | owner/team visibility, entity type, serialized validated filter/sort/group/columns |
| `activities`, `notifications`, `notification_deliveries` | immutable event payload; recipient and delivery idempotency keys |
| `integrations`, `webhook_events`, `sync_jobs` | encrypted credential reference, installation/repository config, provider event ID, status, retry fields |
| `api_tokens`, `idempotency_keys`, `audit_logs` | hashes only for secrets; actor/request metadata and immutable audit payload |
| `kanban_policies`, `kanban_state_policies`, `kanban_wip_limits`, `kanban_sles`, `kanban_class_policies` | immutable policy versions, Definition of Workflow text, overlapping capacity controls, elapsed SLEs, governed classes |
| `issue_flow_runs`, `issue_state_transitions`, `wip_limit_overrides` | lifecycle and transition ledger, exact/estimated quality, rework, blocked/cycle seconds, audited exceptions |
| `kanban_metric_daily`, `outbox_events`, `worker_checkpoints`, `kanban_notifications` | idempotent projections, leased jobs, alert checkpoints, user-visible signals |
| `issue_blocks`, `issue_relationships`, `replenishment_decisions` | blocker intervals, typed dependencies, reproducible pull/defer/reject decisions |
| `kanban_cadence_definitions`, `kanban_review_sessions`, `kanban_review_snapshots`, `kanban_decisions`, `kanban_experiments` | feedback loops, immutable review evidence, ownership, continuous-improvement lifecycle |
| `forecast_cache`, `service_relationships` | deterministic forecast cache identity and advisory cross-team service topology |

## Invariants and indexes

- UUID primary keys; server-generated timestamps; soft archive for business entities, hard delete only for ephemeral webhook/delivery data under retention policy.
- `issues.identifier` is immutable and unique within workspace. Allocate number with a transaction/sequence scoped to `team_id`.
- Validate parent team/workspace equality and reject recursive parentage with a recursive query or service-level cycle check.
- Index every workspace foreign key and dashboard/filter paths: `issues(workspace_id, state_id)`, `(team_id, state_id, updated_at DESC)`, `(project_id, state_id)`, `(assignee user join)`, `(due_date)`, `activities(issue_id, created_at DESC)`.
- Create GIN full-text indexes over normalized issue title/description and comments; maintain a searchable materialized document asynchronously.
- Store rich text as a versioned JSON document plus plaintext extraction for search; sanitize on render and attachment ingestion.
- Enforce one draft and one active observing/enforced policy per workflow with partial unique indexes; one open flow run per issue; one default SLE per policy.
- Use expression uniqueness for nullable metric dimensions so projection retries update one row.
- Treat transition and flow-run evidence as append-only operational history. Policy content becomes immutable after publication.

## Access model

Every business table carries `workspace_id`. Prisma services must scope every query with the caller's membership workspace. Supabase RLS provides a second data boundary for browser-accessible tables; see [security](08-security-and-nfr.md). Server-side privileged clients stay in private modules and never reach browser bundles.
