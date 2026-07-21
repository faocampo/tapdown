# Curve Kanban flow implementation contract

## Outcome and authority

Curve implements Kanban as a persistent team-workflow capability. A team workflow owns its Definition of Workflow, WIP controls, lifecycle evidence, service-level expectations, replenishment order, and delivery metrics. Projects, initiatives, saved views, and dashboard filters select canonical team records and never create competing enforcement scopes.

The implementation follows the minimum Definition of Workflow and flow-measure requirements in the Kanban Guide and uses the Kanban Method feedback-loop and evolutionary-change practices for organizational capabilities. See Kanban Guides ([https://kanbanguides.org/the-kanban-guide/](https://kanbanguides.org/the-kanban-guide/)) and Kanban University ([https://kanban.university/kanban-guide/](https://kanban.university/kanban-guide/)).

## Requirement catalogue

| ID | Priority | Requirement | Verification |
| --- | --- | --- | --- |
| KAN-P0-001 | P0 | Managers create immutable versioned policies with one commitment point, one delivery point, state classifications, explicit policies, WIP limits, and SLEs. | Domain validation and policy API tests |
| KAN-P0-002 | P0 | Publishing begins observation; activation requires a complete valid policy. | Policy lifecycle test and audited activity |
| KAN-P0-003 | P0 | Every transition transport calls the same server application boundary. | REST/MCP contract tests and transition service test |
| KAN-P0-004 | P0 | Enforced limits reject new entries atomically; movement out remains available. | Domain matrix and Postgres contention test |
| KAN-P0-005 | P0 | Manager/admin overrides require the affected limits and a non-empty reason. | Role/reason tests and activity/override rows |
| KAN-P0-006 | P0 | Transition, issue version, flow run, activity, override, and outbox event commit atomically. | Serializable Postgres integration test |
| KAN-P0-007 | P0 | Board columns show capacity, policy state, valid targets, SLE aging, and rollback announcements. | Keyboard E2E and API reconciliation |
| KAN-P0-008 | P0 | WIP, throughput, age, and cycle time derive from lifecycle evidence with visible data quality. | Metric fixture reconciliation |
| KAN-P1-001 | P1 | Every issue uses a governed Standard, Fixed Date, Expedite, or Intangible key. | Schema constraint and class policy tests |
| KAN-P1-002 | P1 | Pull ordering is Expedite, Fixed Date, Standard, Intangible with eligibility and due-date controls. | Replenishment ordering tests |
| KAN-P1-003 | P1 | Blockers and typed relationships persist intervals, ownership, escalation, and dependency evidence. | API authorization and duration tests |
| KAN-P1-004 | P1 | Accessible analytics share filters, tables, CSV exports, and issue drill-through semantics. | Chart accessibility and export reconciliation |
| KAN-P1-005 | P1 | Worker signals are idempotent and survive retries. | Deduplication-key and worker retry tests |
| KAN-P2-001 | P2 | Cadences and sessions persist frozen metric snapshots, decisions, owners, and follow-ups. | Snapshot immutability test |
| KAN-P2-002 | P2 | Experiments retain hypothesis, baseline, target, outcome, and policy linkage. | Lifecycle and audit tests |
| KAN-P2-003 | P2 | Forecasts use deterministic bootstrapped daily throughput, 10,000 simulations, and P50/P70/P85/P95 outcomes. | Seed reproducibility tests |
| KAN-P2-004 | P2 | Forecasting requires 20 exact delivery observations and excludes cancellations and estimated history. | Insufficiency and filtering tests |
| KAN-P2-005 | P2 | Demand/capability and service-network reads preserve workspace and team authorization. | Cross-tenant denial tests |

## Counting and lifecycle rules

- One issue contributes one item. Parent and child issues contribute independently when committed.
- Pre-commitment queues, archived items, cancelled items, and completed runs do not contribute current WIP.
- Commitment through delivery contributes WIP. Blocked items retain their effective pre-block state and continue consuming every applicable limit.
- State, grouped-state, workflow, and class-specific limits can overlap. Entry requires every applicable limit to pass.
- Movement inside a controlled group preserves group WIP and still evaluates the destination state limit.
- Existing excess WIP remains valid. Exits are allowed and additional entries are rejected.
- A backward movement before delivery remains in the active run. A delivered issue recommitted to active work opens a rework run.
- Cycle time is continuous elapsed time from commitment to delivery. Waiting and blocked time remain included; blocked and active-touch time are reported separately.
- Throughput counts exact delivered runs. Rework is included and identifiable. Cancellation closes a run without entering throughput or cycle-time percentiles.

## Transaction algorithm

`PostgresKanbanRepository.transition` runs at serializable isolation and performs this sequence:

1. Resolve the authenticated workspace/team boundary.
2. Replay a prior immutable transition for the same workspace/request ID.
3. Lock the issue row and validate `expectedVersion`.
4. Validate the workflow edge.
5. Load and validate the active policy version.
6. Acquire sorted transaction-scoped advisory locks for every policy limit.
7. Read canonical team WIP and evaluate projected overlapping limits.
8. Record observation violations or reject enforced entry with `WIP_LIMIT_EXCEEDED`.
9. Validate authorized override limits and reason.
10. Open, continue, deliver, or rework the flow run.
11. Update the issue and append transition, activity, override, and outbox evidence.
12. Return the issue and a freshly calculated capacity snapshot.

Stable flow errors are `WIP_LIMIT_EXCEEDED`, `KANBAN_POLICY_INVALID`, `KANBAN_POLICY_NOT_ACTIVE`, `OVERRIDE_REASON_REQUIRED`, `FLOW_VERSION_CONFLICT`, `SLE_NOT_CONFIGURED`, and `INSUFFICIENT_FLOW_HISTORY`.

## Persistence and isolation

The Prisma baseline contains policy configuration, lifecycle, daily metrics, blocking, relationships, replenishment decisions, reviews, experiments, forecasts, service relationships, notifications, and worker checkpoints. Every Kanban table carries `workspace_id`. The Supabase operational migration adds partial uniqueness constraints, check constraints, RLS read policies, browser-write revocations, deterministic advisory locking, outbox leasing, and observation-mode seed/backfill SQL.

Production uses `KANBAN_PERSISTENCE_MODE=postgres`. Explicit `demo` mode provides isolated product review without external services. `KANBAN_FLOW_ENABLED` and `KANBAN_WIP_ENFORCEMENT_ENABLED` are deployment controls; disabling enforcement retains policies and metrics while teams return to warning-only operation.

The initial migration marks inferred timestamps as incomplete evidence. Exact transition and flow-run rows become the historical source of truth. Percentiles and forecasts accept exact completed runs only.

## Interfaces

The REST surface is versioned under `/api/v1`. Core routes cover policy lifecycle, team board, metrics, transitions, replenishment, blockers, relationships, cadences, reviews, experiments, forecasts, demand/capability, service network, notifications, and CSV export. `/api/openapi` generates OpenAPI 3.1 request schemas from the same Zod definitions used by REST validation.

MCP read tools expose workflow policy, flow metrics, review, forecast, demand/capability, and service network. Confirmed issue mutation uses the same runtime transition and returns stable capacity failures. Supabase bearer-token validation resolves the actor before MCP tools execute.

## Worker projections and notifications

The transition transaction writes an outbox event with a unique deduplication key. Workers lease batches through `FOR UPDATE SKIP LOCKED`, retry exponentially, and dead-letter after the retry budget. Transition projections upsert timezone-bucketed daily metrics, invalidate affected forecast caches after delivery, and create deduplicated SLE notifications. Review reminders enqueue one Slack delivery per reminder-window key.

Operational dashboards track transition latency/error rate, WIP rejections, overrides, policy activation failures, board latency, worker lag, dead letters, SLE notification volume, forecast cache behavior, and authorization denials.

## User experience and accessibility

The Kanban flow route provides team selection, keyboard and pointer drag sensors, visible state/group/workflow capacity, queue and active styling, governed class text, SLE age/status, oldest-item age, replenishment pull, and live rollback announcements. Analytics use repository-native SVG with named descriptions, focusable points, tabular equivalents, and CSV downloads. Policy, forecast, and review actions expose their evidence and audit consequences.

## Rollout and rollback

Apply the Prisma baseline for empty targets. For an existing target, mark its current schema as the baseline and apply forward migrations only. Apply Supabase RLS/operational migrations before browser exposure. Run in observation until every manager confirms workflow points, explicit policies, at least one WIP limit, and a default SLE. Managers activate enforcement per workflow.

Rollback deploys the prior image and changes enforcement to warning-only. Append-only transitions and flow runs remain retained. Database corrections use forward migrations and forecast/metric projections can be rebuilt from the ledger.
