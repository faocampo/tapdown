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

## Invariants and indexes

- UUID primary keys; server-generated timestamps; soft archive for business entities, hard delete only for ephemeral webhook/delivery data under retention policy.
- `issues.identifier` is immutable and unique within workspace. Allocate number with a transaction/sequence scoped to `team_id`.
- Validate parent team/workspace equality and reject recursive parentage with a recursive query or service-level cycle check.
- Index every workspace foreign key and dashboard/filter paths: `issues(workspace_id, state_id)`, `(team_id, state_id, updated_at DESC)`, `(project_id, state_id)`, `(assignee user join)`, `(due_date)`, `activities(issue_id, created_at DESC)`.
- Create GIN full-text indexes over normalized issue title/description and comments; maintain a searchable materialized document asynchronously.
- Store rich text as a versioned JSON document plus plaintext extraction for search; sanitize on render and attachment ingestion.

## Access model

Every business table carries `workspace_id`. Prisma services must scope every query with the caller's membership workspace. Supabase RLS provides a second data boundary for browser-accessible tables; see [security](08-security-and-nfr.md). Server-side privileged clients stay in private modules and never reach browser bundles.
