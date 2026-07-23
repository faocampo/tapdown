# Curve AI-Agent Technical Execution Plan

**Source plan:** [Prioritized implementation plan for AI execution](13-product-security-and-linear-assessment.md#8-prioritized-implementation-plan-for-ai-execution)
**Execution model:** one primary AI implementation agent, sequential vertical slices, explicit human approvals for external effects
**Scope:** P0.0 through P2.4 from Section 8; no deployment, credential rotation, provider-account creation, email, Slack, merge, or production database mutation without a human instruction

## 1. Operating contract for the implementation agent

### 1.1 Definition of done

A slice is complete only when all of the following are true:

1. Domain behavior is covered by failing-then-passing unit tests.
2. Public inputs and outputs are covered by Zod/OpenAPI/MCP contract tests where applicable.
3. Database changes are forward-compatible, tested on an empty database and an upgrade fixture, and have a written rollback/forward-fix note.
4. UI behavior calls the same application service as REST, MCP, Slack, and worker adapters.
5. Authorization, tenancy, audit, idempotency, and outbox behavior are tested for every mutation.
6. The relevant lint, type, test, build, integration, accessibility, performance, and security gates pass.
7. The agent records what changed, validation evidence, remaining risk, and the next blocked decision in the implementation log or PR description.

Screens, static fixtures, mock API acknowledgements, and manually edited database rows do not satisfy completion criteria.

### 1.2 Agent execution rules

- Inspect `git status`, the target files, existing tests, migrations, and package scripts before every slice. Preserve unrelated work.
- Treat `prisma/schema.prisma` as the application schema source and use forward Prisma/Supabase migrations for database changes. Do not edit `src/generated/prisma/**` directly.
- Use application services as the only mutation authority. React components, REST routes, MCP tools, Slack actions, webhooks, and workers are adapters.
- Use server-derived actor and workspace context. Do not trust workspace, role, team, user, or authorization fields supplied by a browser, MCP client, webhook body, or LLM.
- Keep browser-visible DTOs minimized. Keep secret values, provider tokens, raw webhook bodies, and agent prompts/logs out of generic activity feeds.
- Use stable IDs, optimistic versions, idempotency keys, append-only audit events, and outbox records for every consequential mutation.
- Add dependencies only after checking version, license, advisory state, bundle/runtime impact, and lockfile diff. Prefer repository-native primitives before adding a dependency.
- Use feature flags for incomplete capability: disabled by default, authorized at the server, observable, and removable through a safe forward fix.
- Never invent a passing integration, worker, provider, or deployment result. Return an explicit `not_configured`, `unavailable`, or `needs_approval` state.
- Stop for human direction before creating external resources, sending a message, invoking a paid agent/provider, changing a shared environment, or changing a policy that can affect active work.

### 1.3 Common implementation loop

```text
Read current behavior
  -> write/update failing tests and contract examples
  -> add forward migration and authorization model
  -> implement domain + application service
  -> add repository transaction and outbox/audit behavior
  -> connect REST/MCP/worker/UI adapters
  -> run validation matrix
  -> inspect diff and record rollout/rollback notes
```

### 1.4 Existing anchors

| Area | Current anchors | AI-agent instruction |
|---|---|---|
| Authentication | [actor resolver](../src/lib/auth/actor.ts), [proxy](../src/proxy.ts), [server client](../src/lib/auth/server.ts) | Replace conditional demo fallback with validated production configuration and a central actor model. |
| Persistence | [Prisma schema](../prisma/schema.prisma), [baseline migration](../prisma/migrations/20260721000000_baseline/migration.sql), [Supabase migrations](../supabase/migrations) | Add only forward migrations; maintain a clean-install and upgrade test path. |
| Kanban authority | [runtime](../src/modules/kanban/application/runtime.ts), [service](../src/modules/kanban/application/service.ts), [PostgreSQL repository](../src/modules/kanban/infrastructure/postgres-repository.ts) | Preserve this transaction authority and route all state changes through it. |
| Prototype shell | [workspace app](../src/components/workspace-app.tsx), [seed data](../src/modules/work/infrastructure/seed.ts) | Replace seed reads and component-only mutations incrementally; retain fixtures only for tests/demo mode. |
| Worker | [outbox poller](../workers/outbox.ts), [job handlers](../workers/index.ts), [worker deployment](../deploy/k8s/worker.yaml) | Add a reproducible executable worker, lease recovery, projections, schedules, and health. |
| Public contracts | [Kanban schemas](../src/modules/kanban/application/schemas.ts), [OpenAPI](../src/modules/kanban/application/openapi.ts), [MCP server](../src/modules/agent/mcp-server.ts) | Define schemas once and derive REST/OpenAPI/MCP contracts from them. |
| Delivery controls | [CI workflow](../.github/workflows/ci.yml), [web deployment](../deploy/k8s/web.yaml), [environment guide](ENVIRONMENT.md) | Add security/performance checks and separate workload identities before production use. |

## 2. Dependency order

```text
P0.0 security and tenancy
  -> P0.1 persistent work core
    -> P0.2 worker, truthful projections, operational gates
      -> P1.0 action/query/view system
        -> P1.1 demand-to-delivery operating loop
          -> P2.0 governed agent execution
            -> P2.1 architecture/C4 graph
              -> P2.2 availability, execution-thread, and threat models
            -> P2.3 screenshot-to-code evidence loop
          -> P2.4 frozen stakeholder reports and delivery
```

P2.3 needs P2.0 and P1.0. P2.4 needs P0.2 and P1.1; it may consume P2 findings but must not depend on an unfinished provider integration.

## 3. P0.0 — Security boundary and database invariants

### Objective

Make every read and mutation fail closed, tenant-scoped, team-aware, idempotent, auditable, rate-bounded, and safe to operate from a fresh database.

### Slice P0.0-A — Validated runtime configuration and fail-closed identity

**Target files**

- Add `src/lib/config.ts` or `src/lib/env.ts` with a server-only Zod environment schema.
- Update [actor resolver](../src/lib/auth/actor.ts), [proxy](../src/proxy.ts), [server client](../src/lib/auth/server.ts), [MCP route](../src/app/api/mcp/route.ts), auth routes, health route, and worker bootstrap.
- Update [.env.example](../.env.example), [environment guide](ENVIRONMENT.md), Docker/Kubernetes manifests, and CI validation.

**Implementation steps**

1. Define separate schemas for web, worker, migration, and local demo/test modes.
2. Require Supabase URL/key, application URL, database role URL, encryption key, and only the secrets used by each workload.
3. Permit `CURVE_DEMO_MODE=true` only in `development` or `test`; reject it at process startup in production.
4. Remove the hard-coded administrator fallback from actor resolution and MCP transport.
5. Make readiness return failure when required security configuration is invalid; retain a narrowly scoped liveness endpoint that does not disclose configuration detail.
6. Normalize errors into a typed problem response with request ID, stable code, and correct HTTP status.

**Tests**

- Missing authentication configuration yields unavailable/fail-closed behavior for UI, REST, MCP, and worker boot.
- Production plus demo mode fails configuration validation.
- Invalid bearer/cookie returns 401; a valid authenticated actor reaches only its active workspace memberships.
- Configuration diagnostics never expose secret values.

**Gate**

No subsequent persistence work begins until there is no reachable code path that returns a demo administrator in production.

### Slice P0.0-B — Central actor, authorization, and team-role model

**Target files**

- Extend [actor resolver](../src/lib/auth/actor.ts) and Kanban actor types.
- Add `src/modules/authz/` with `authorize(actor, action, resource)` and resource loaders.
- Update Kanban repository, standard work services, REST route wrapper, MCP server, export routes, Slack actions, and webhook follow-up processors.

**Implementation steps**

1. Model actor identity as user ID, workspace memberships/status, effective team memberships/roles, allowed token scopes, auth method, and request ID.
2. Define a typed action catalog, for example `issue.read`, `issue.create`, `issue.transition`, `workflow.policy.manage`, `block.resolve`, `review.manage`, `agent.run.start`, and `report.deliver`.
3. Define resource loaders that resolve the object and its workspace/team before authorization; never authorize from a request-supplied workspace ID alone.
4. Enforce member, manager, and administrator rules at the application-service boundary. Managers are team-scoped; administrators are workspace-scoped.
5. Keep a compact authorization decision record for audit/logging: actor, action, resource kind/ID, workspace, team, decision, and denial reason code.
6. Wrap every `/api/v1` route, MCP tool, CSV export, Slack action, and future agent command with the same actor/authorization boundary.

**Tests**

- Anonymous requests return 401; wrong-workspace and wrong-team requests return 403 or privacy-preserving 404 according to the endpoint contract.
- Managers cannot administer a workflow or resolve a blocker for an unassigned team.
- A suspended membership loses access immediately.
- MCP tool scope is narrower than REST scope when its token is narrower.

**Gate**

Produce an authorization matrix test that enumerates action x role x workspace x team ownership before adding new mutation routes.

### Slice P0.0-C — RLS, least-privilege database roles, and tenant references

**Target files**

- New forward migrations under `prisma/migrations/` and `supabase/migrations/`.
- [Prisma schema](../prisma/schema.prisma), [database helper](../src/lib/db.ts), and repository transaction helpers.
- Add Postgres test fixtures under a dedicated integration-test directory.

**Implementation steps**

1. Inventory every table, exposing role, required row predicate, and allowable commands.
2. Enable and force RLS on every browser-exposed table in one forward migration; revoke `PUBLIC` and `anon` unless explicitly needed.
3. Replace generic workspace-only rules with owner, team, recipient, workspace-public, and administrator rules as appropriate.
4. Create non-owner, non-`BYPASSRLS` web and worker database roles. Reserve the owner/migration role for schema changes only.
5. In each trusted application transaction, set transaction-local actor/workspace claims consumed by policy functions. Do not accept those claims from the client.
6. Add workspace-aware foreign keys or transactionally validate every cross-object reference: blocker owner/issue, relation source/target, facilitator, review owner, experiment owner, cadence team/workflow, and service relationship endpoints.
7. Keep migration order deterministic and verify both empty and pre-existing schema upgrades.

**Tests**

- Two-workspace CRUD matrix through PostgREST and through the web/worker database roles.
- Owner-only saved views, recipient/team-only notifications, team-scoped work, and administrator exceptions.
- Cross-workspace references fail atomically with no partial row/audit/outbox write.
- A deliberately unscoped query under the web or worker role cannot cross workspace boundaries.
- Fresh and upgrade databases have the same `relrowsecurity`, grants, policies, indexes, and constraints.

**Gate**

Do not expose browser reads for a table until its RLS/role tests pass. Do not use a PostgreSQL owner connection for runtime requests.

### Slice P0.0-D — Idempotency, audit durability, and bounded requests

**Implementation steps**

1. Separate server-generated trace/request IDs from client idempotency keys.
2. Store an idempotency record keyed by actor, route/action, workspace, resource ID, normalized payload hash, and bounded expiry.
3. Reauthorize a replay before returning the original result; reject a different actor, resource, route, or payload under the same key.
4. Make every privileged command write business state, immutable audit event, activity/transition evidence, and outbox event in one transaction.
5. Define route-level body limits, schema string/array limits, user/workspace/IP quotas, and explicit 413/429 contracts.
6. Move expensive forecast/import work to worker jobs with budgets and cancellation.

**Tests**

- Replay behavior is deterministic for a retry and rejected for mismatched ownership/payload.
- Database failure rolls back issue state, transition/audit/activity, override, and outbox together.
- Oversized input returns 413; quota exhaustion returns 429; permitted retry returns the original success.

### Slice P0.0-E — Secrets, workload isolation, and security CI

**Implementation steps**

1. Split Kubernetes secrets/config by web, worker, migration, bootstrap, Slack, GitLab, and AI-provider needs.
2. Define a service-account and NetworkPolicy matrix; pin images by digest; add pod/container security contexts, read-only root filesystem where compatible, dropped capabilities, seccomp, and worker probes.
3. Add CI jobs for migration/RLS integration, route authorization, dependency audit policy, SAST, secret scan, container scan/SBOM, and MCP scope contracts.
4. Add structured security telemetry: authorization denials, rate limits, idempotency conflicts, webhook replay, worker dead letters, and forbidden agent attempts.

**Gate**

The web workload must be unable to read worker-only provider/integration credentials, verified in deployment tests rather than documented only.

## 4. P0.1 — Persistent work-management core

### Objective

Replace seed-backed and browser-only work behavior with canonical, authenticated, persistent operations without changing the Kanban transition authority.

### Slice P0.1-A — Authenticated workspace/team/workflow discovery

**Implementation steps**

1. Add a workspace-context query that returns only authorized workspaces, teams, workflows, states, and role capabilities.
2. Resolve the active workspace from authenticated membership and route slug; resolve team/workflow IDs from the database, not `team-web` or `wf-development` constants.
3. Add a server-backed bootstrap route/query for the workspace shell, with a minimal DTO and explicit `empty_workspace` state.
4. Remove production imports of [seed data](../src/modules/work/infrastructure/seed.ts) from [workspace app](../src/components/workspace-app.tsx), standard APIs, MCP reads, and Kanban Flow selectors.
5. Preserve fixtures only in tests and explicit demo mode.

**Tests**

- A seeded Supabase workspace with UUIDs loads in the same UI that a local fixture uses.
- Switching workspace changes visible teams/workflows without leaking data.
- No production bundle/API route imports seed data.

### Slice P0.1-B — Work repositories and typed command/query contracts

**Target structure**

```text
src/modules/work/
  domain/             invariants and DTO types
  application/        commands, queries, schemas, services
  infrastructure/     Prisma repositories and mappers
src/app/api/v1/       thin HTTP adapters only
```

**Implementation steps**

1. Define Zod schemas and DTOs for issue, comment, project, initiative, pagination, filters, and problem responses.
2. Implement repository methods with explicit workspace/team predicates, cursor pagination, stable ordering, and DTO field selection.
3. Implement create/update/archive issue and comment services with optimistic versions, activity/audit/outbox writes, and object authorization.
4. Implement issue list/detail/search queries against PostgreSQL. Search must respect authorization, filters, pagination, and ranking; it cannot return fixture rows.
5. Derive OpenAPI and MCP input/output schemas from the same Zod source.

**Tests**

- Contract tests prove Zod, OpenAPI, and MCP remain synchronized.
- Queries never return an unauthorized workspace/team row.
- Issue/comment mutations persist, increment version, emit activity/audit/outbox, and survive reload/new browser session.

### Slice P0.1-C — Persistent issue UI and canonical transitions

**Implementation steps**

1. Replace local `useState(seedIssues)` in [workspace app](../src/components/workspace-app.tsx) with query hooks/server components that call the canonical APIs.
2. Add creation, detail, edit, comment, assignment, labels, and error/empty/loading states against persisted data.
3. Read allowed next states from `TransitionIssueService`; never render an unrestricted client-side state picker.
4. Route board drag/drop, drawer status menu, bulk status actions, REST, MCP, and Slack actions through one command adapter around `TransitionIssueService`.
5. Use optimistic updates only with server version and capacity snapshots; rollback restores focus, selection, and an accessible error announcement.
6. Keep no-policy legacy workflows explicit and auditable until a Kanban policy is published.

**Tests**

- E2E: create issue, refresh, comment from a second session, transition, receive a conflict, and recover.
- Contract: all transition entry points return the same success/failure code for equivalent input.
- Accessibility: keyboard-only state change and drag/drop feedback announce target, WIP failure, and rollback.

### Slice P0.1-D — Projects, initiatives, and search foundations

**Implementation steps**

1. Implement project/initiative CRUD, detail reads, archive lifecycle, and relationship validation with authorization/audit/outbox.
2. Add project and initiative detail routes before enriching roadmap UI. Each page initially exposes canonical metadata, attached issue list, and source timestamps.
3. Replace static roadmap/initiative cards with exact project/initiative queries; represent unavailable or incomplete history clearly.
4. Implement query filters for team, workflow, project, initiative, assignee, state, class of service, date, and text once; reuse them across list, board, dashboard, and search.

**Gate**

There is one persistent record and one allowed-transition decision for every visible production issue. No production route returns `PENDING` or acknowledgement-only mutation data.

## 5. P0.2 — Worker, truth, and operational gates

### Objective

Make outbox delivery, metrics, notifications, integrations, and system evidence recoverable, observable, idempotent, and performance-bounded.

### Slice P0.2-A — Reproducible worker executable and lease recovery

**Target files**

- Add `workers/main.ts` or equivalent worker entrypoint.
- Update [outbox poller](../workers/outbox.ts), [worker handlers](../workers/index.ts), Docker build definitions, and [worker deployment](../deploy/k8s/worker.yaml).
- Add a forward migration for claim/reclaim semantics.

**Implementation steps**

1. Create a worker process that validates worker-only config, creates one Prisma client, polls with bounded concurrency, and handles `SIGTERM`/`SIGINT` without abandoning claimed work.
2. Add readiness/liveness/heartbeat behavior and a unique worker instance ID.
3. Change claim logic so expired `processing` leases are eligible for recovery. Use `FOR UPDATE SKIP LOCKED`, deterministic leases, exponential retry, maximum attempts, and dead-letter state.
4. Ensure handler exceptions are captured by the job lifecycle; no projection can strand a claimed event before `markFailed` runs.
5. Build and reference an explicit worker image/command from the repository; never rely on an unspecified `curve-worker:latest` behavior.

**Tests**

- Kill a worker after claim; a second worker reclaims and completes exactly once.
- Ten workers process a mixed batch without duplicate side effects.
- Exhausted retries become visible dead letters with diagnostic data redacted.

### Slice P0.2-B — Idempotent projections, exact metrics, and scheduled signals

**Implementation steps**

1. Replace increment-on-retry daily metrics with deterministic recalculation/upsert keyed by workspace, team, workflow, date, state, and class.
2. Build state intervals from the immutable transition ledger once, then derive WIP, throughput, cycle time, blocked time, active time, SLE age, and percentiles from exact intervals.
3. Add dataset version/data-quality metadata to every metric response; exclude estimated/unavailable histories where required.
4. Add periodic scans for SLE warning/breach, stale work, blocker escalation, overdue overrides, fixed-date risk, and bottleneck persistence. Deduplicate notification emission.
5. Move Monte Carlo forecasts beyond a safe synchronous budget to a worker; cache by dataset version and normalized input hash.
6. Return server-generated chart buckets and drill-through queries. Remove client-synthesized historical series.

**Tests**

- Replaying any outbox event yields byte-equivalent metric/notification state.
- Chart totals reconcile with the underlying issue/flow-run list for the same filters.
- SLE status changes with elapsed time even without a user mutation.
- Timezone boundaries and daylight-saving transitions produce correct daily buckets.

### Slice P0.2-C — Connection lifecycle, query budgets, and observability

**Implementation steps**

1. Correct [database helper](../src/lib/db.ts) to reuse one process-level Prisma client in production and configure external/driver pooling deliberately.
2. Add connection-pool, query-duration, transaction-retry, and saturation telemetry.
3. Replace board and metric in-memory scans with indexed, bounded SQL/repository projections. Fetch only requested lanes and historical windows.
4. Return transition deltas and capacity snapshots instead of refetching the entire board and metrics after every move.
5. Add tracing correlation across request, actor, workspace, issue, outbox event, worker job, provider webhook, and notification delivery.

**Performance gates**

- Board query p95 <= 800 ms at 10,000 issues.
- Transition p95 <= 700 ms under normal contention.
- Current metrics p95 <= 1.5 s; one-year chart p95 <= 2 s.
- Worker lag <= 30 seconds; cached forecast p95 <= 250 ms.

### Slice P0.2-D — Webhooks, integration health, and release gates

**Implementation steps**

1. Persist provider event ID, normalized workspace binding, payload hash, received timestamp, verification result, and processing state before returning webhook success.
2. Reject duplicate/replayed events and enqueue normalized work transactionally.
3. Build integration health: connection owner, scopes, last success/failure, cursor, error class, replay action, and secret-rotation reminder without exposing secrets.
4. Add Playwright E2E, axe/screen-reader checks, Postgres concurrency/RLS tests, load tests, dependency audit policy, SAST, container scan/SBOM, and secret checks to CI.

**Gate**

Metrics, notifications, webhooks, and integrations are presented only when their processing state is live and auditable; otherwise UI reports the exact unavailable/degraded state.

## 6. P1.0 — Unified interaction and query system

### Objective

Create one permission-aware interaction model and one reusable query/view model across all work surfaces.

### Slice P1.0-A — Action registry and reversible command model

**Implementation steps**

1. Add `src/modules/actions/` with `ActionDefinition`, availability predicate, input schema, authorization action ID, handler, audit type, optimistic policy, and reversible/compensating action definition.
2. Register issue, project, initiative, comment, view, policy, replenishment, review, and future agent actions.
3. Build a generic action executor that resolves actor/resource, authorizes, validates, calls the application service, returns a typed result, and emits audit/outbox evidence.
4. Implement undo as an explicit compensating command with version/precondition checks; do not mutate audit history or silently reverse externally observed actions.
5. Surface the registry through buttons, context menus, keyboard shortcuts, multi-select, command palette, REST, MCP, and Slack adapters.

**Tests**

- The same action ID yields the same authorization and command result through UI, REST, MCP, and Slack fixtures.
- Disabled actions provide a user-visible reason without leaking unauthorized data.
- Undo works only when its declared preconditions still hold.

### Slice P1.0-B — Canonical filter AST, URL state, and saved views

**Implementation steps**

1. Define a versioned, validated filter AST and query DTO for entity kind, scope, predicates, sort, group, layout, visible fields, and density.
2. Parse temporary filter overrides from URL parameters and serialize them deterministically for deep links.
3. Implement `SavedView` commands/queries with owner/private/team/workspace visibility, favorites, contextual placement, subscriptions, and optimistic versioning.
4. Use one query compiler for list, board, dashboard, export, review agenda, report source, and agent retrieval. Enforce allowed fields/operators per entity and role.
5. Add cursor pagination and stable ordering; document semantics for archived/completed/hidden work.

**Tests**

- A view produces equivalent item IDs/totals across every consumer for the same dataset version.
- A private view cannot be discovered/read by another member; a shared view respects team scope.
- URL restore preserves filter, grouping, drawer selection, and back-button behavior.

### Slice P1.0-C — Fast accessible workspace interactions

**Implementation steps**

1. Implement command palette search over available action definitions and contextually ranked entities.
2. Add inline editing, contextual menus, selection model, bulk action toolbar, keyboard shortcuts, focus management, and undo feedback.
3. Replace component-only selection with route-controlled drawers; preserve scroll, filters, selection, and creation drafts.
4. Add display options: list/board layout, group, sort, visible fields, density, and saved defaults.
5. Add accessibility semantics, live announcements, reduced-motion behavior, color-independent status/badges, and table fallbacks for charts.

**Gate**

Every action available to a mouse user has a keyboard and assistive-technology path where applicable, and every saved view is a truthful query scope rather than a client-only preference.

### P1.0 completion evidence

- GitHub issue `#61` completes the remaining saved-view and browser-interaction proof.
- `src/modules/work/application/views-runtime.ts` resolves one authorized issue scope with deterministic ordering, item IDs, total, filter hash, and dataset version.
- List, team board, dashboard, CSV export, frozen report snapshots, and MCP retrieval consume that same scope through versioned public contracts.
- Private, team, workspace, tenant, and team-publication rules are enforced before a view query runs.
- Browser coverage verifies URL-controlled issue drawers, backward/forward navigation, trigger focus restoration, and a successful compensating undo with visible status feedback.

## 7. P1.1 — Product operating loop

### Objective

Connect incoming demand, prioritization, capacity-aware delivery, customer evidence, project/initiative management, integrations, and stakeholder updates into one traceable system.

### Slice P1.1-A — Demand Inbox and triage decisions

**Schema additions**

Add forward-migrated entities such as `DemandItem`, `DemandSource`, `TriageDecision`, and typed links to issue/project/customer/evidence. Use stable states: `new`, `accepted`, `duplicate`, `declined`, `snoozed`, and `deferred`.

**Implementation steps**

1. Ingest demand from manual entry, Slack, GitLab, import, and later customer sources into an append-only source/evidence record.
2. Implement accept, duplicate, decline, snooze, and defer commands with actor, reason, timestamp, and canonical target where relevant.
3. Convert accepted demand into a replenishment candidate; do not bypass WIP commitment.
4. Rank candidates by governed class, due-date risk, dependency readiness, expected value/risk, and replenishment rank.
5. Provide a demand inbox view, bulk triage actions, and an auditable decision history.

**Tests**

- Every accepted demand item has a traceable candidate/issue link; no acceptance creates committed WIP by itself.
- Duplicate resolution preserves source links and redirects future lookups to the canonical record.

### Slice P1.1-B — Project/initiative operating pages and updates

**Implementation steps**

1. Add milestone, dependency, risk, decision, resource, and update models only after defining owner/team/workspace constraints.
2. Build project/initiative detail pages from canonical queries: objective, progress source, health, timeline, milestone status, linked views/issues, dependencies, risks, decisions, architecture links, and latest update.
3. Define structured updates with frozen source metrics, health transition, change summary, confidence, decisions needed, owners, and follow-up date.
4. Compute update staleness from elapsed time plus material scope/flow/blocker/dependency/runtime changes.
5. Add initiative rollups with direct drill-through; never roll up a synthetic status without showing source project evidence.

**Tests**

- Project/initiative rollups match related canonical records.
- Update reads remain reproducible after later data changes because they reference a frozen snapshot.

### P1.1-B completion evidence

- GitHub issue `#62` implements the canonical rollup and frozen-update proof.
- `src/modules/work/domain/rollups.ts` derives automatic project progress from authorized issue/state evidence, preserves explicit manual progress, derives initiative progress from contributing project rollups, and assigns deterministic dataset versions.
- `src/modules/work/application/runtime.ts` uses the same rollups for project, initiative, dashboard, and detail reads. Structured project updates are created in a serializable transaction that validates manager/admin authority and active workspace owners, updates project health/version, freezes issue/milestone/risk/decision evidence, and writes activity, audit, outbox, and idempotency records atomically.
- Browser-authored `sourceSnapshot` values are rejected by the strict shared Zod contract. OpenAPI publishes the update input, frozen snapshot, rollup, staleness, and operating-detail response schemas from those shared definitions.
- Project detail exposes progress source, completed/total/blocked counts, issue drill-through, dataset identity, update freshness, and frozen update evidence. Initiative detail exposes its progress source, at-risk project count, contributing project evidence, and direct project drill-through.
- Domain, demo runtime, mocked Postgres transaction, authorization, contract, browser, reload-persistence, and WCAG A/AA tests verify deterministic rollups, cross-scope denial, frozen-snapshot reproducibility, source-change staleness, and accessible operating pages.

### Slice P1.1-C — Customer evidence and contextual insights

**Implementation steps**

1. Add `Customer`, `CustomerRequest`, `Evidence`, and `Opportunity` models with consent/retention classification and typed links.
2. Preserve source quote, source system ID, customer/segment, value/risk, and access rules. Do not expose sensitive customer text through broad search, MCP, or reports by default.
3. Add evidence aggregation and theme clustering as reviewable output; store the model/extractor version, prompt/input references, confidence, and human decision.
4. Place exact insights beside saved views and project pages with accessible tables, CSV, filters, and drill-through.

### Slice P1.1-D — GitLab, Slack, notifications, and reviews

**Implementation steps**

1. Complete durable GitLab event normalization: repository, branch, commit, merge request, pipeline, deployment, and issue links.
2. Complete Slack linking: thread association, authorized action callbacks, subscription outcomes, self-noise suppression, and delivery receipts.
3. Add notification preferences by user/team/view/outcome; enforce recipient/team RLS.
4. Surface Kanban cadences, reviews, replenishment decisions, experiments, and follow-ups in the standard workspace rather than a separate prototype page.
5. Use the worker/outbox for all external delivery; record idempotency, provider response class, retry, and dead-letter state.

**Gate**

A demand item can be followed from source to triage decision, replenishment, commitment, code/integration evidence, delivery, outcome, and a reproducible stakeholder update.

## 8. P2.0 — Agent execution control plane

### Objective

Enable Codex, Claude Code, or another approved coding provider to work from Curve tasks without reducing human accountability, tenant isolation, or deployment controls.

### Slice P2.0-A — Agent domain and policy model

**Schema additions**

Add `AgentProviderConnection`, `AgentEnvironment`, `AgentRun`, `AgentRunEvent`, `AgentArtifact`, `AgentApproval`, `ExecutionPolicy`, and `RepositoryConnection`. Every row includes `workspaceId`; selected rows include team/project/issue ownership and append-only event ordering.

**Implementation steps**

1. Define provider-neutral interfaces: `prepare`, `start`, `stream`, `ask`, `approve`, `cancel`, `collectArtifacts`, and `verifyCompletion`.
2. Define run states: `queued`, `provisioning`, `running`, `awaiting_input`, `awaiting_approval`, `completed`, `failed`, `cancelled`, `expired`.
3. Store an immutable task-packet snapshot containing issue, acceptance criteria, selected comments, related decisions, architecture evidence, repository revision, and policy version.
4. Keep a human accountable owner on the issue; store delegated agent execution separately.
5. Define approval classes for secret access, external network expansion, command elevation, PR creation, merge, deployment, data mutation, and budget increase.

**Tests**

- A run cannot start without authorized repository/environment/policy access.
- A provider cannot receive data from another workspace or a field outside the approved task packet.
- State transitions are append-only, ordered, idempotent, and actor-attributed.

### Slice P2.0-B — First provider adapter and isolated execution

**Implementation steps**

1. Choose one provider after a human confirms available credentials and permitted environment. Implement Codex or Claude Code first; keep the provider interface stable for later adapters.
2. Provision a dedicated branch/worktree/container or approved remote environment pinned to repository revision and dependency lockfile.
3. Use short-lived repository credentials and a secret broker; redact secrets from prompts, terminal events, artifacts, and notifications.
4. Enforce command allowlist/denylist, network egress policy, CPU/time/cost budget, filesystem scope, and cancellation.
5. Stream normalized events to Curve through the outbox/realtime channel with backpressure and redaction.
6. Collect artifacts: branch, commits, patch/diff, test/lint/build results, review URL, screenshots, and structured failure reason.

**Tests**

- Integration fake/provider contract proves retry/cancellation/deduplication behavior.
- An agent cannot reach a forbidden host, repository, path, secret, merge, or deployment action.
- A completed run references an exact commit/diff/test artifact, not merely an LLM message.

### Slice P2.0-C — Human approval and review UX

**Implementation steps**

1. Add issue-level agent run UI with live status, question/answer, budget, artifacts, approval queue, and audit trail.
2. Require explicit human approval at policy boundaries; approval is time-bounded and scoped to one action/run.
3. Create review/PR links only after validation artifacts are available; never auto-merge or auto-deploy by default.
4. Record human acceptance/rejection/rework and feed outcomes into agent-quality metrics.

**Gate**

Every agent action can be traced to a human actor, approved policy, environment, exact source revision, immutable event sequence, bounded cost, and verified output artifact.

## 9. P2.1 — Architecture graph and C4 association

### Objective

Turn repository, database, API, deployment, integration, and runtime evidence into a versioned architecture graph that can be reviewed, corrected, and linked to work.

### Slice P2.1-A — Snapshot and evidence ingestion

**Schema additions**

Add `ArchitectureSnapshot`, `ArchitectureComponent`, `ArchitectureRelationship`, `ArchitectureEvidence`, `ArchitectureDecision`, `IssueArchitectureLink`, and `ArchitectureReview`.

**Implementation steps**

1. Define snapshot inputs: Git revision, parsed Prisma schema, OpenAPI contract, Kubernetes/IaC manifests, integration configuration metadata, and optional trace/telemetry dataset version.
2. Implement deterministic extractors first. Each component/edge must retain extractor, source URI/path, revision, line/range, confidence, and captured timestamp.
3. Use an LLM only to propose classifications, names, descriptions, missing edges, or review findings; retain original evidence and require user confirmation for semantic changes.
4. Version snapshots immutably. Corrections create a new snapshot or an explicit override/evidence record; no historical graph is silently rewritten.

### Slice P2.1-B — C4 views and work associations

**Implementation steps**

1. Generate System Context, Container, and Component views from the graph using an accessible SVG/graph renderer and tabular fallback.
2. Link issues/projects/initiatives/experiments to components with typed relations: `changes`, `depends_on`, `risks`, `owns`, `validates`.
3. Add architecture review commands that create findings/tasks only after human confirmation.
4. Provide diff between architecture snapshots, source evidence navigation, and stale-evidence indicator.

**Tests**

- Given a fixture repository/schema/OpenAPI/deployment set, extraction is deterministic.
- Every displayed node/edge links to evidence/revision or is clearly marked as a proposed inference.
- Correcting a component does not mutate an earlier snapshot.

## 10. P2.2 — Availability, execution-thread, and threat modeling

### Objective

Analyze architecture behavior with deterministic calculations and evidence-backed, reviewable LLM assistance.

### Slice P2.2-A — Availability and failure-path modeling

**Implementation steps**

1. Add models for `ServiceObjective`, `DependencyAssumption`, `FailureMode`, `RecoveryPlan`, `AvailabilityScenario`, and `ModelResult` tied to an architecture snapshot.
2. Represent redundancy, common-cause failure, timeout, retry, queue durability, degraded mode, RTO, RPO, and dependency availability as explicit inputs.
3. Implement deterministic calculation code with unit-tested formulas; the LLM may identify missing assumptions but may not invent numeric inputs or calculate authoritative outcomes.
4. Create findings with assumption, impact range, confidence, owner, validation experiment, and linked remediation work.

### Slice P2.2-B — Execution-thread topology

**Implementation steps**

1. Ingest trace/span data under a normalized correlation ID model for request, webhook, outbox event, worker job, agent run, notification, and deployment.
2. Construct execution threads showing synchronous calls, async queues, retries, locks, transactions, fan-out, approvals, and eventual consistency boundaries.
3. Detect critical path, unbounded fan-out, retry storms, missing correlation, lock contention, timeout mismatch, and queue backlog patterns with deterministic rules.
4. Use LLM analysis only to summarize trace-backed evidence or propose experiments; display exact trace IDs and time ranges.

### Slice P2.2-C — Threat modeling

**Implementation steps**

1. Generate trust-boundary/data-flow candidates from the architecture graph and execution threads.
2. Apply a structured STRIDE checklist by component, data store, integration, and agent tool boundary.
3. Store finding evidence, precondition, actor, impact, mitigation, verification test, owner, status, and linked work.
4. Require security-owner review before changing severity, accepting risk, or creating external notifications.

**Gate**

Every availability or threat conclusion shows its assumptions and architecture/trace evidence. LLM-generated narratives are labelled as proposals until reviewed.

## 11. P2.3 — Screenshot-to-code evidence loop

### Objective

Create a repeatable line from observed UI behavior to a grounded task, an isolated coding run, and verified after-state evidence.

### Slice P2.3-A — Reproducible UI evidence

**Implementation steps**

1. Add `UIEvidence`, `UIAnnotation`, `VisualComparison`, and typed issue/artifact links with route, viewport, browser, environment, commit, feature flags, actor role, and accessibility snapshot.
2. Establish Playwright scenarios with deterministic seed/fixture setup, authenticated role setup, network mocking policy, and screenshot masking.
3. Capture screenshots, DOM/accessibility snapshots, console errors, network failures, and trace/correlation IDs as immutable artifacts.
4. Apply retention, access, redaction, and sensitive-data classification before any screenshot is sent to an LLM or coding provider.

### Slice P2.3-B — Annotation, task creation, and visual verification

**Implementation steps**

1. Build region annotation with coordinates, user description, desired outcome, severity, and linked route/component/architecture node.
2. Generate an issue draft with before evidence and proposed acceptance criteria. Require a human to confirm scope before delegating code changes.
3. Pass only approved, redacted evidence into the agent task packet.
4. After implementation, rerun the exact scenario at the produced commit. Store before/after/diff images, DOM/accessibility differences, tests, and reviewer decision.
5. Define visual-diff thresholds per scenario; require human review when thresholds exceed tolerance or accessibility regressions appear.

**Gate**

An accepted UI change links before evidence, approved issue, agent run, exact commit, CI results, after evidence, visual/accessibility comparison, and human acceptance.

## 12. P2.4 — Frozen stakeholder reports and delivery

### Objective

Generate source-cited, audience-specific reports from immutable snapshots and deliver them once through approved Slack/email channels.

### Slice P2.4-A — Snapshot, template, and source model

**Schema additions**

Add `ReportSnapshot`, `ReportTemplate`, `ReportSection`, `ReportSource`, `ReportApproval`, and `ReportDelivery`. Include workspace/team/audience scope, source dataset version, query/view IDs, template version, retention, redaction status, and delivery idempotency key.

**Implementation steps**

1. Freeze the exact metrics, issue/project/initiative lists, decisions, risks, and source URLs before narrative generation.
2. Define template schemas for executive, product leadership, engineering leadership, and team audiences.
3. Generate a narrative draft constrained to snapshot sources. Validate that every metric equals the source value and every claim has one or more source references.
4. Make LLM output editorial only: it cannot add facts absent from the snapshot, choose recipients, or deliver a report.
5. Render a reviewable HTML/PDF document using an approved renderer after dependency/security review; store the rendered checksum and version.

### Slice P2.4-B — Approval and idempotent external delivery

**Implementation steps**

1. Add preview, redaction review, source drill-through, approval/rejection, and revision UI.
2. Resolve recipients from authorized lists/channels, opt-out policy, and template audience. Require a human approval for each new report snapshot or policy-approved scheduled run.
3. Queue Slack/email delivery through the outbox with a unique recipient/template/snapshot key.
4. Persist provider response, delivery receipt, retry/dead-letter state, and immutable delivery history.
5. Expose a stable report URL; messages carry a concise audience-specific summary and link rather than raw sensitive content.

**Tests**

- A report remains reproducible after source data changes because it reads only its frozen snapshot.
- Citation validator rejects unsupported narrative claims and mismatched totals.
- Retry does not duplicate a recipient delivery.
- Unauthorized users cannot preview, export, or deliver another team's report.

**Gate**

Every delivered PDF and message is reproducible from a frozen, authorized source set and an explicit approval/delivery record.

## 13. Cross-phase validation matrix

| Gate | P0.0 | P0.1 | P0.2 | P1.0 | P1.1 | P2.x |
|---|---:|---:|---:|---:|---:|---:|
| Unit/domain tests | required | required | required | required | required | required |
| Zod/OpenAPI/MCP contract tests | required | required | required | required | required | required for agent/report tools |
| Two-tenant/RLS tests | required | required | required | required | required | required |
| Postgres transaction/concurrency tests | required | required | required | where mutating | where mutating | required for approvals/delivery |
| E2E and accessibility | baseline | required | required | required | required | required where user-facing |
| Load/performance tests | limits | list/query | worker/metrics | views/actions | integration/report | agent/model/report budgets |
| Security/dependency/container checks | required | required | required | required | required | required |
| Feature flag and rollback test | required | required | required | required | required | required |

## 14. Agent handoff format after every slice

The AI agent must return a short structured handoff before beginning the next slice:

```md
## Slice P?.? status

Outcome: completed | blocked | needs human decision
Requirements satisfied: [IDs]
Files changed: [path + reason]
Migrations: [name, forward/rollback note]
Contracts: [REST/OpenAPI/MCP changes]
Validation: [commands, result]
Security/tenancy checks: [result]
Performance evidence: [result or not applicable]
Feature flag/rollout: [state]
Known risks: [specific]
Human decision required: [only if needed]
Next slice: [ID and first failing test]
```

The next slice starts only after this handoff shows persisted behavior, validation evidence, and no unresolved violation of the prior slice's exit criteria.
