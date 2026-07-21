# API, MCP, and AI specification

## REST conventions

- Base path: `/api/v1`; JSON request/response; UTC ISO 8601 timestamps; UUID resource IDs plus human issue identifiers.
- Authentication: Supabase access token validated server-side. Authorization occurs in application services for every resource.
- Pagination: cursor (`page[after]`, `page[size]`, max 100); list responses include `meta.nextCursor`.
- Mutation: `Idempotency-Key` header required for POST and external-action endpoints.
- Errors: `{ "error": { "code", "message", "requestId", "details" } }`; stable codes include `UNAUTHENTICATED`, `FORBIDDEN`, `NOT_FOUND`, `VALIDATION_FAILED`, `CONFLICT`, `RATE_LIMITED`.

## Resource endpoints

| Resource | Endpoints |
| --- | --- |
| Workspace/team | `GET /workspaces`, `GET/POST /workspaces/{id}/teams`, `PATCH /teams/{id}` |
| Workflow/config | `GET/POST/PATCH /workflows`, `/workflow-states`, `/labels`, `/issue-templates` |
| Initiatives/projects | `GET/POST /initiatives`, `GET/PATCH /initiatives/{id}`, equivalent projects paths, `POST /{id}/recalculate-progress` |
| Issues | `GET/POST /issues`, `GET/PATCH /issues/{id}`, `POST /issues/{id}/transition`, `/comments`, `/attachments`, `/links`, `/sub-issues` |
| Views/search/dashboard | `GET/POST /saved-views`, `GET /search`, `GET /dashboard` |
| Integrations | `GET/POST/PATCH /integrations`, OAuth start/callback paths, read-only connection health |

`POST /issues/{id}/transition` takes `toStateId`, optional `reason`, and `expectedVersion`; a version mismatch returns `409 CONFLICT`. PATCH accepts an `If-Match` entity version for concurrent editing.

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
