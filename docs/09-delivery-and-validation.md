# Delivery and validation plan

## Phased delivery

| Phase | Deliverable | Exit criteria |
| --- | --- | --- |
| 0. Foundations | Repo, CI, environments, auth, DB schema, RLS, design primitives, observability | Google login works; unauthorized cross-workspace tests fail correctly; deployment healthy |
| 1. Work core | Teams/workflows, initiatives/projects/issues, comments, activity, attachments, progress | Both workflows pass end-to-end; hierarchy/invariants validated |
| 2. Navigation | Board/list/filter/saved views, search, roadmap, dashboard | Each view meets performance targets and drill-through works |
| 3. Connected work | GitLab/Slack OAuth and signed webhook/event flows, notifications | Sandbox integration tests prove link, post, action, idempotent redelivery |
| 4. Agent and migration | REST OpenAPI, MCP, AI proposal/confirmation, ClickUp Import Center | Agent actions honor roles; representative ClickUp migration passes reconciliation |
| 5. Hardening | Security/performance/accessibility/recovery validation, rollout | Acceptance criteria signed off; runbooks and rollback tested |
| K0. Kanban foundation | Policy versions, transition ledger, flow runs, outbox, RLS, observation mode | Policy is valid; historical quality is visible; all transports share one transition decision |
| K1. Operational Kanban | WIP-aware board, SLE aging, mandatory metrics, replenishment, blockers, analytics | Concurrent capacity test passes; board and metrics reconcile; alerts are idempotent |
| K2. Organizational Kanban | Reviews, decisions, experiments, forecasts, demand/capability, service network | Snapshots are immutable; forecasts reproducible; cross-workspace access denied |

## Required automated tests

- **Unit**: workflow transition validation, progress calculation, permissions, filter parser, identifier extraction, idempotency, import mapping.
- **Integration**: Prisma/Postgres repositories, RLS policies, API commands, storage signed uploads, webhook signature verification, job retry/outbox.
- **Contract**: OpenAPI schema and MCP input/output schemas; GitLab/Slack fixture payloads.
- **E2E**: Google-authenticated user creates/updates/comment/searches issue; manager configures workflow; roadmap and dashboard; Slack/GitLab happy paths; permission denial.
- **Accessibility**: automated axe scan plus keyboard-only checks of issue create/edit, board transition, filter builder, modal, and search.
- **Performance**: seeded representative workspace with six teams and at least 10,000 issues; verify p95 targets for list, search, dashboard, and mutations.
- **Security**: dependency scan, secret scan, SAST, authorization matrix tests, OWASP-oriented negative tests, webhook replay/signature tests, and attachment validation tests.
- **Kanban concurrency**: ten transitions competing for one slot; deterministic limit-lock order; exactly one accepted entry; retries return the original result.
- **Kanban mathematics**: WIP, throughput, age, cycle time, blocked time, flow efficiency, percentiles, daily timezone buckets, and forecast fixtures reconcile.
- **Operational release**: `npm run webhooks:integration:test` proves atomic webhook receipt, replay, health, and isolation; `npm run performance:gates` enforces the 10,000-issue Kanban budgets; `npm run test:e2e` includes axe and named keyboard/dialog semantics.

## Release gates

1. Database migrations reversible or backed by a documented restore/forward-fix plan; staging migration rehearsed with production-like data volume.
2. All tests pass in CI; no critical/high unresolved security finding; dependency/licence review approved.
3. ClickUp sample migration reconciles entity counts and required fields; errors are downloadable and safely rerunnable.
4. GitLab and Slack production credentials are configured, verified, and observed in a test channel/repository.
5. Product owners validate the five acceptance criteria from the product specification.
6. Rollback includes previous image, feature flags for integrations/AI, database migration response, and user communication owner.
7. Kanban observation data has been reviewed by every team manager; commitment/delivery points, explicit state policies, at least one limit, and a default SLE are confirmed before enforcement.
