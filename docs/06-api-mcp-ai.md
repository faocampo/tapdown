# API, MCP, and AI specification

## REST conventions

- Base path: `/api/v1`; JSON request/response; UTC ISO 8601 timestamps; UUID resource IDs plus human issue identifiers.
- Authentication: Supabase access token validated server-side. Authorization occurs in application services for every resource.
- Pagination: cursor (`page[after]`, `page[size]`, max 100); list responses include `meta.nextCursor`.
- Mutation: `Idempotency-Key` header required for POST and external-action endpoints.
- Errors: `{ "error": { "code", "message", "requestId", "details" } }`; stable flow codes include `WIP_LIMIT_EXCEEDED`, `KANBAN_POLICY_INVALID`, `KANBAN_POLICY_NOT_ACTIVE`, `OVERRIDE_REASON_REQUIRED`, `FLOW_VERSION_CONFLICT`, `SLE_NOT_CONFIGURED`, and `INSUFFICIENT_FLOW_HISTORY` alongside the common platform codes.

## Resource endpoints

| Resource | Endpoints |
| --- | --- |
| Workspace/team | `GET /workspaces`, `GET/POST /workspaces/{id}/teams`, `PATCH /teams/{id}` |
| Workflow/config | `GET/POST/PATCH /workflows`, `/workflow-states`, `/labels`, `/issue-templates` |
| Initiatives/projects | `GET/POST /initiatives`, `GET/PATCH /initiatives/{id}`, equivalent projects paths, `POST /{id}/recalculate-progress` |
| Issues | `GET/POST /issues`, `GET/PATCH /issues/{id}`, `POST /issues/{id}/transition`, `/comments`, `/attachments`, `/links`, `/sub-issues` |
| Views/search/dashboard | `GET/POST /saved-views`, `GET /search`, `GET /dashboard` |
| Integrations | `GET/POST/PATCH /integrations`, OAuth start/callback paths, read-only connection health |
| Kanban policy | `GET /workflows/{id}/kanban-policy`, `POST/PATCH /workflows/{id}/kanban-policies`, publish and enforcement actions |
| Kanban operations | `GET /teams/{id}/kanban-board`, `GET /teams/{id}/flow-metrics`, `POST /teams/{id}/replenishment/pull`, blockers and relationships |
| Kanban improvement | `/kanban/cadences`, `/kanban/reviews`, `/kanban/experiments`, `/kanban/forecasts`, `/kanban/demand-capability`, `/kanban/service-network` |

`POST /issues/{id}/transition` takes `toStateId`, optional `reason`, `expectedVersion`, and an optional authorized `{limitIds, reason}` override. A stale version returns `409 FLOW_VERSION_CONFLICT`; capacity rejection returns `422 WIP_LIMIT_EXCEEDED` with the affected limit snapshots.

## MCP server

Expose a remote MCP endpoint at `/api/mcp` with Streamable HTTP. Authenticate users through OAuth-compatible bearer tokens; resolve workspace explicitly in tool inputs and reject cross-workspace access. MCP uses the same services, validation, audit events, rate limits, and scope checks as REST. The protocol transport/authorization design follows the [Model Context Protocol specification](https://modelcontextprotocol.io/specification/2025-06-18).

| Tool | Access | Input/output |
| --- | --- | --- |
| `search_work` | Read | query/filters → ranked entities |
| `get_issue` / `get_project` / `get_initiative` | Read | identifier/ID → complete permitted record |
| `list_my_work` / `get_dashboard` | Read | workspace/filter → scoped summary |
| `create_issue_draft` | Write proposal | fields → validated draft, no persistence |
| `apply_issue_change` | Write | proposed patch + `confirmed: true` + version → changed issue |
| `add_comment` | Write | issue, body, `confirmed: true` → comment |
| `get_workflow_policy` / `get_flow_metrics` | Read | workflow/team filters → governed policy and persisted metrics |
| `get_kanban_review` / `get_flow_forecast` | Read | review/forecast input → immutable snapshot or deterministic confidence levels |
| `get_demand_capability` / `get_service_network` | Read | workspace scope → organizational flow signals |

Tool descriptions must state mutation impact. Never expose stored integration credentials, raw attachment data, user secrets, or unrestricted database queries to MCP.

## AI assistant

AI is an application feature, not an authority. It receives only the minimum workspace-scoped records that a user can access. Use structured schemas for every output: `{summary, risks[], nextActions[], proposedChanges[]}`. Proposed changes include field-level before/after values and require the user to confirm before the normal mutation service executes them.

| Capability | Grounding | Output |
| --- | --- | --- |
| Issue/project summary | Issue, permitted comments, linked GitLab metadata | Concise status, blockers, next actions |
| Draft issue | User prompt + selected team/project template | Title, description, labels, priority, acceptance criteria |
| Triage support ticket | Ticket content + configured workflow/labels | Category, severity, assignment suggestion, response draft |
| Workspace Q&A | Authorized search retrieval with source links | Answer with entity citations and uncertainty when context is missing |

Log model, prompt-template version, input entity IDs, output, latency, cost estimate, confirmation and mutation result. Redact secrets/tokens and attachment binaries before model calls. Add per-user and per-workspace quotas with clear failure/retry UX.
