# Curve Product, Security, and Competitive Assessment

**Assessment date:** 2026-07-21
**Repository revision reviewed:** `ca37d86`
**Audience:** CPO/CTO, product and engineering leads, developers, security reviewers
**Deployment assumption:** Internal use behind a VPN, with authenticated employees, service integrations, automation clients, and selected inbound webhooks

## Executive assessment

Curve currently contains two products at different maturity levels:

1. **A comparatively advanced Kanban control plane.** The repository contains policy versioning, commitment and delivery points, SLEs, overlapping WIP limits, optimistic concurrency, transactional transitions, flow runs, governed classes of service, replenishment, metrics, forecasts, blockers, review snapshots, decisions, and experiments.
2. **A prototype daily work-management shell.** The main issues, projects, initiatives, dashboard, roadmap, search, comments, settings, and much of the MCP/AI behavior still read seeded objects or mutate browser state without becoming canonical Supabase records.

This split is Curve's most important product and engineering issue. The interface suggests that Curve is a system of record, while many daily actions outside the Kanban path are not durable. The most valuable near-term move is to connect the polished shell to one authenticated, server-authoritative work model and make the existing Kanban policy engine part of every ordinary issue interaction.

Security has two release-blocking defects in the repository configuration:

- Missing Supabase configuration silently creates a hard-coded administrator instead of failing closed.
- The migration set grants authenticated reads to tables for which row-level security is not consistently enabled on a clean installation.

A VPN reduces opportunistic internet scanning. It does not address a trusted-but-curious employee, a stolen employee session, compromised integration credentials, a mistaken secret deployment, a vulnerable browser, or a workload reached through an exposed ingress. NIST's zero-trust guidance explicitly treats network location as insufficient proof of trust: **NIST SP 800-207 — Zero Trust Architecture** ([https://csrc.nist.gov/pubs/sp/800/207/final](https://csrc.nist.gov/pubs/sp/800/207/final)).

### Prioritized outcome

| Priority | Required outcome | Why it comes first |
|---|---|---|
| **P0** | Fail-closed identity, correct tenant/team authorization, complete RLS, scoped secrets, bounded requests | Prevents an internal user or deployment mistake from becoming an administrator or crossing workspace boundaries |
| **P0** | Persistent issues, projects, initiatives, comments, search, and dashboard using the same application services as Kanban | Establishes Curve as a truthful system of record |
| **P0** | Functional outbox worker, recoverable leases, idempotent projections, real historical metrics, and production test gates | Makes transitions, alerts, dashboards, and audits operationally reliable |
| **P1** | One action system, durable saved views, triage/replenishment, project updates, evidence, integrations, and contextual analytics | Gives users a fast, coherent daily workflow comparable to Linear |
| **P2** | Governed coding agents, architecture intelligence, reliability/threat models, screenshot-to-code, and stakeholder reporting | Closes the loop from product intent to code, runtime evidence, and communication |

## 1. Scope and method

The assessment covered the hand-written application and operational surface:

- Next.js routes, React components, authentication helpers, API wrappers, MCP server, and integration handlers;
- Kanban domain, application services, PostgreSQL repository, workers, and tests;
- Prisma schema and migrations, Supabase migrations, seed/bootstrap scripts, RLS and grants;
- Docker and Kubernetes deployment artifacts, environment documentation, CI, and package definitions;
- product, UX, API, security, delivery, and Kanban specifications in `docs/`.

Generated Prisma client code and installed third-party package source were treated as derived/vendor artifacts; their source schema, declared versions, lockfile, advisories, and locally relevant behavior were inspected instead.

### Validation performed

| Check | Result | Interpretation |
|---|---|---|
| `npm run lint` | Passed | Current checked source satisfies the configured linter |
| `npm run typecheck` | Passed | TypeScript contracts compile |
| `npm test` | Passed: 9 files, 32 tests | The present unit-oriented suite passes |
| `npm run build` | Passed | The production Next.js build completes |
| `npm audit --json` | 4 advisories: 2 high, 2 moderate | Supply-chain findings remain; context is detailed in SEC-P3-01 |
| Tracked-file secret-pattern scan | No matching common key/private-key patterns | Useful negative signal; not a substitute for repository history and secret-manager review |
| Postgres concurrency/RLS/E2E/accessibility/performance suite | Not present | The strongest documented acceptance claims are not yet continuously verified |

The repository contains 35 `route.ts` handlers: 32 under `/api`, including 27 under `/api/v1`. The codebase has strong unit coverage for selected Kanban calculations, but no real Postgres lock-contention test, two-tenant RLS authorization matrix, or browser-level regression suite.

## 2. Current product and architecture state

### 2.1 Capability maturity map

Scale: 0 = absent, 1 = visual/prototype, 2 = partial vertical slice, 3 = usable foundation, 4 = strong implementation with missing operational gates, 5 = production-proven.

| Capability | Maturity | Verified current state |
|---|---:|---|
| Kanban policy, transactional transition, WIP, and SLE domain | 4 | Rich policy model, versioning, transition validation, capacity enforcement, flow runs, and SLE rules are implemented |
| Kanban analytics, reviews, decisions, and experiments | 2 | Persistence and partial routes/UI exist, while some chart data is synthesized and several command workflows are incomplete |
| Standard issue workflow | 1 | Main issue create/edit/comment/status operations live in React state; the API POST returns a representative `PENDING` object |
| Projects and initiatives | 1 | Schema exists, while primary screens are static/seeded and lack complete detail workflows |
| Search and dashboard | 1 | Standard routes return seeded or representative data; several flow chart datasets are synthesized client-side |
| Authentication and authorization | 2 | Supabase resolution and membership models exist, but fail-open and team-scope defects prevent trustworthy enforcement |
| Integrations | 1 | Slack/GitLab signature verification exists; event processing is acknowledgement-only |
| Worker and notifications | 1 | Claim and handler code exists, but no executable polling loop is wired; most handlers only log |
| MCP and AI | 1 | Tool contracts exist, but reads are partly seed-backed and some mutations acknowledge success without persistence |
| Deployment and operations | 2 | Docker/Kubernetes/CI artifacts exist; workload identity, secrets, image provenance, pod confinement, monitoring, and release gates need completion |

### 2.2 Evidence for the maturity split

- The main workspace imports seed objects and initializes issues in component state: [workspace-app.tsx](../src/components/workspace-app.tsx#L16).
- Issue creation and state changes update that local state: [workspace-app.tsx](../src/components/workspace-app.tsx#L57).
- The issues route reads seeds and its POST does not persist a canonical issue: [issues API](../src/app/api/v1/issues/route.ts#L4).
- The standard dashboard and search endpoints are seed-backed: [dashboard API](../src/app/api/v1/dashboard/route.ts#L3), [search API](../src/app/api/v1/search/route.ts#L3).
- The AI proposal response is deterministic/canned rather than provider-backed: [AI proposals API](../src/app/api/v1/ai/proposals/route.ts#L4).
- In contrast, the PostgreSQL Kanban transition path locks the issue, checks optimistic versioning, applies policy/WIP decisions, updates flow state, and writes transition evidence: [PostgreSQL Kanban repository](../src/modules/kanban/infrastructure/postgres-repository.ts#L229).
- The primary Kanban screen still begins from hard-coded seed team and workflow identifiers, which do not match generated Supabase UUIDs: [kanban-flow.tsx](../src/components/kanban-flow.tsx#L9), [bootstrap-supabase.ts](../scripts/bootstrap-supabase.ts#L15).

### 2.3 Architectural direction

The target architecture should make the application services—not a screen, API adapter, or agent—the authority:

```text
React / REST / MCP / Slack / Coding Agent
                 |
          Action + Query contracts
                 |
     Authorization + application services
                 |
      PostgreSQL repositories + outbox
                 |
       workers / projections / delivery
```

Every adapter should receive the same policy decision and use the same auditable command. This is especially important for state transitions, overrides, comments, agent actions, report delivery, and integration automation.

## 3. Security risk assessment

### 3.1 Threat model for an internal VPN deployment

The realistic actors and failure modes are:

- a legitimate employee exploring data outside their assigned team or workspace;
- a manager with broader UI visibility than their actual management assignment;
- a stolen browser session, laptop, API token, Slack token, or MCP credential;
- a CI, worker, or web workload compromised through a dependency or application flaw;
- a secret rename or failed injection that changes security behavior;
- a malicious or replayed inbound webhook;
- an agent following an untrusted URL, retrieving hostile content, or receiving prompt injection;
- a fresh environment whose database policies differ from the developer database.

Authorization should therefore be enforced at both the application-service and database layers. OWASP recommends deny-by-default, validating authorization on every request, and preferring relationship/attribute-aware rules: **OWASP Authorization Cheat Sheet** ([https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html)).

### 3.2 P0 — Release blockers

#### SEC-P0-01 — Conditional authentication bypass creates an administrator

**Finding.** When either public Supabase variable is missing, `resolveActor()` returns a hard-coded administrator. The page proxy also allows access, and MCP accepts any non-empty bearer value before granting the same fallback identity when Supabase is unavailable.

**Evidence.** [actor.ts](../src/lib/auth/actor.ts#L6), [proxy.ts](../src/proxy.ts#L4), [MCP route](../src/app/api/mcp/route.ts#L11).

**Internal exposure.** A secret rename, failed secret mount, partial rollout, preview environment, or operator error silently makes every reachable VPN user an administrator.

**External exposure.** If ingress, a preview URL, or port-forwarding makes the workload internet reachable during the same failure, the application becomes an unauthenticated administrative surface.

**Recommendation.** Add startup environment validation and fail process readiness when mandatory production variables are missing. Allow seed/demo identity only behind `CURVE_DEMO_MODE=true`; refuse startup when this flag and `NODE_ENV=production` coexist. Require real bearer validation for every MCP request.

**Acceptance.** Production starts only with a complete validated environment; missing/invalid auth configuration produces no usable HTTP listener; automated tests prove UI, REST, exports, MCP, and workers fail closed.

#### SEC-P0-02 — Clean-install tenant isolation is not reproducible

**Finding.** The Prisma migration creates row-level policies but does not enable RLS. The Supabase foundation enables RLS for a subset of tables, while a later migration grants authenticated `SELECT` on tables omitted from that enablement list, including identity/membership and relationship tables.

**Evidence.** [workspace RLS policies](../prisma/migrations/20260721120000_workspace_rls_policies/migration.sql#L45), [authenticated grants](../prisma/migrations/20260721123000_grant_authenticated_read/migration.sql#L10), [Supabase foundations](../supabase/migrations/202607210001_foundations.sql#L26).

**Exposure.** On a clean database built from repository artifacts, an authenticated employee can query cross-workspace rows through an exposed database API because policies do not execute until RLS is enabled. This finding describes migration behavior; it does not by itself prove that a particular already-running database is exposed.

**Recommendation.** Enable and `FORCE ROW LEVEL SECURITY` on every exposed table in the same migration that defines policies and grants. Revoke `PUBLIC` and `anon` by default. Adopt non-owner, non-`BYPASSRLS` web and worker database roles; each application transaction must set trusted transaction-local actor/workspace claims that the policy functions validate. Reserve the owner role for migrations only. Generate an explicit table/operation/role matrix and test it using two workspaces, multiple teams, owners, recipients, members, managers, and administrators. PostgreSQL documents that RLS policies only apply after RLS is enabled, and that owners normally bypass it unless RLS is forced: **PostgreSQL — Row Security Policies** ([https://www.postgresql.org/docs/current/ddl-rowsecurity.html](https://www.postgresql.org/docs/current/ddl-rowsecurity.html)).

**Acceptance.** A fresh and upgraded database produce identical policy states; every unauthorized cross-tenant CRUD attempt fails through both Prisma/application services and PostgREST.

### 3.3 P1 — High-priority security work

These items rank immediately below the two unconditional release blockers. SEC-P1-01, SEC-P1-02, SEC-P1-03, SEC-P1-06, SEC-P1-08, SEC-P1-09, and SEC-P2-07 are nevertheless **mandatory P0 delivery prerequisites** before persistent work data, production integrations, or external access are enabled.

| ID | Risk and evidence | Realistic impact | Concrete recommendation |
|---|---|---|---|
| **SEC-P1-01** | Five `/api/v1` route groups do not resolve an actor: [issues](../src/app/api/v1/issues/route.ts#L6), [dashboard](../src/app/api/v1/dashboard/route.ts#L5), [search](../src/app/api/v1/search/route.ts#L5), [AI proposals](../src/app/api/v1/ai/proposals/route.ts#L8), and [ClickUp dry-run](../src/app/api/v1/imports/clickup/dry-run/route.ts#L8). | Today they expose fixture/compute behavior. Once connected to Postgres or an LLM, the same routes become tenant-data or model-spend exposure. | Introduce a mandatory authenticated API wrapper for `/api/v1`; derive workspace from server identity; test every route anonymously and cross-tenant. |
| **SEC-P1-02** | Generic workspace RLS applies to ownership-sensitive tables such as saved views and notifications: [RLS migration](../prisma/migrations/20260721120000_workspace_rls_policies/migration.sql#L49), [SavedView](../prisma/schema.prisma#L442), [KanbanNotification](../prisma/schema.prisma#L905). | Any workspace member may directly read another user's personal views or another recipient/team's notifications, reviews, decisions, and forecasts. | Replace generic policies with entity-specific owner, team, recipient, and public-workspace rules. |
| **SEC-P1-03** | Team membership roles are discarded during actor resolution; policy administration uses workspace-level management, and `resolveBlock` checks workspace but not team membership: [actor.ts](../src/lib/auth/actor.ts#L25), [policy repository](../src/modules/kanban/infrastructure/postgres-repository.ts#L66), [block resolution](../src/modules/kanban/infrastructure/postgres-repository.ts#L225). | A workspace manager can administer another team's workflow; a member can resolve another team's blocker if they know its identifier. | Preserve effective team roles and centralize `authorize(actor, action, resource)`; managers operate only on assigned teams. |
| **SEC-P1-04** | Cadences, experiments, blockers, reviews, and service relationships accept cross-object UUIDs without consistent same-workspace validation or tenant-aware foreign keys: [repository](../src/modules/kanban/infrastructure/postgres-repository.ts#L185), [schema](../prisma/schema.prisma#L727). | Cross-workspace object association can corrupt tenant attribution and misroute downstream reviews, reports, notifications, or agent actions. A later consumer that joins the referenced object could also introduce disclosure. | Validate all references in one transaction and add composite workspace-aware foreign keys/unique keys where PostgreSQL permits. |
| **SEC-P1-05** | MCP identity/scope enforcement is inconsistent; multiple reads bypass `assertWorkspace`, `list_my_work` is hard-coded to `u1`, and all accepted tokens receive read/write scopes: [MCP server](../src/modules/agent/mcp-server.ts#L12), [MCP route](../src/app/api/mcp/route.ts#L28). | Current unscoped tools expose global fixture content and can report false success for non-persisted mutations. Persisted cross-tenant exposure becomes immediate if they are connected to repositories without first adding authorization. | Use the same repositories and authorization service as REST; derive workspace/actor from the token; apply per-tool scopes and field minimization; audit every tool call and result. |
| **SEC-P1-06** | Client-controlled `X-Request-ID` is reused as transition idempotency and replayed before resource authorization/payload binding: [api.ts](../src/lib/api.ts#L13), [repository](../src/modules/kanban/infrastructure/postgres-repository.ts#L229). | A known request ID can disclose another team's transition result; collisions can suppress an unrelated command. | Separate trace and idempotency IDs. Bind stored results to actor, route, resource, normalized payload hash, and workspace; reauthorize every replay. |
| **SEC-P1-07** | No application-level quotas/body limits; ClickUp accepts up to 50,000 records, Slack buffers the full body, and forecasts allow a worst-case loop of roughly 182.5 million iterations: [dry-run](../src/app/api/v1/imports/clickup/dry-run/route.ts#L6), [Slack webhook](../src/app/api/webhooks/slack/route.ts#L5), [forecast schema](../src/modules/kanban/application/schemas.ts#L43). | One authenticated employee, integration bug, or external webhook flood can exhaust web CPU/memory and database connections. | Enforce ingress and route limits, per-user/workspace quotas, webhook maximums, login throttling, cancellation, and async jobs for forecasts/imports. |
| **SEC-P1-08** | Web and worker pods consume the same `curve-runtime` secret: [web deployment](../deploy/k8s/web.yaml#L11), [worker deployment](../deploy/k8s/worker.yaml#L11). | A web compromise exposes every credential placed in `curve-runtime`; if populated according to the documented shared environment set, that includes worker-only AI/integration credentials. | Split web, worker, migration, bootstrap, and integration identities; grant each the minimum database/API permissions and secret subset. |
| **SEC-P1-09** | Prisma connects directly with `DATABASE_URL`, and the example configuration uses the PostgreSQL owner role: [db.ts](../src/lib/db.ts#L8), [.env.example](../.env.example#L6). PostgreSQL owners and `BYPASSRLS` roles normally bypass RLS. | An accidentally unscoped server query can cross tenants even if browser/PostgREST policies are correct. | Create distinct least-privileged web and worker database roles without ownership or `BYPASSRLS`; scope grants by operation and test accidental unscoped queries against them. |

The authorization findings align with the primary risks in **OWASP API Security Top 10 2023 — Broken Object Level Authorization** ([https://owasp.org/API-Security/editions/2023/en/0x11-t10/](https://owasp.org/API-Security/editions/2023/en/0x11-t10/)).

Security acceptance must explicitly prove:

- every protected route returns 401 anonymously and 403 for an authenticated cross-tenant actor;
- every owner/team/recipient rule is exercised through PostgREST as well as application services;
- managers cannot administer unassigned teams;
- cross-workspace reference IDs fail atomically;
- every MCP tool rejects wrong-workspace and insufficient-scope tokens;
- idempotency replay with another actor, issue, route, or payload is rejected;
- oversized requests return 413 and exhausted quotas return 429;
- the web workload cannot read worker-only secrets;
- the least-privileged web/worker database roles cannot cross tenants through an accidentally unscoped query.

### 3.4 P2 — Important hardening

| ID | Finding | Recommendation |
|---|---|---|
| **SEC-P2-01** | `next.config.ts` sets framing/content-type/referrer headers but no CSP or HSTS; no centralized Origin/CSRF enforcement exists: [next.config.ts](../next.config.ts#L7). Supabase server clients supply no explicit `cookieOptions`: [server client](../src/lib/auth/server.ts#L8), [password route](../src/app/auth/password/route.ts#L15). The installed `@supabase/ssr` defaults observed locally set `httpOnly:false` and do not default `Secure`. | Add a nonce-based CSP, HSTS at trusted HTTPS ingress, secure host-only cookie policy, and Origin/`Sec-Fetch-Site` plus CSRF checks for cookie-backed mutations. Test the actual production `Set-Cookie` attributes. Reference: **OWASP CSRF Prevention Cheat Sheet** ([https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html](https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html)). |
| **SEC-P2-02** | Google-domain restrictions are applied in the `/w` proxy rather than the central actor path: [proxy.ts](../src/proxy.ts#L24). | Validate active account, domain, membership, and suspension status centrally for UI, API, MCP, exports, Slack actions, and agents. |
| **SEC-P2-03** | Some privileged changes and audit rows are not atomic; a no-policy transition returns after changing the issue without the full append-only evidence path, and transitions cascade with issues: [policy activation](../src/modules/kanban/infrastructure/postgres-repository.ts#L118), [no-policy transition](../src/modules/kanban/infrastructure/postgres-repository.ts#L242), [schema](../prisma/schema.prisma#L655). | Append state and audit evidence atomically; deny ledger updates/deletes to runtime roles; retain audit history independently of mutable business records. |
| **SEC-P2-04** | Slack/GitLab signatures are checked, but provider event IDs/hashes are not durably claimed before acknowledgment: [GitLab webhook](../src/app/api/webhooks/gitlab/route.ts#L10), [Slack webhook](../src/app/api/webhooks/slack/route.ts#L9). | Persist event identity/payload hash transactionally, reject replay, enqueue normalized workspace-bound work, and expose delivery/replay health. |
| **SEC-P2-05** | General URL validation accepts schemes/hosts that would become unsafe once preview, screenshot, architecture, or agent fetchers follow them: [block route](../src/app/api/v1/issues/[id]/blocks/route.ts#L7). | Allow `https:` and explicit development exceptions; block loopback, private, link-local, metadata, and DNS-rebinding targets in server fetchers. |
| **SEC-P2-06** | The bootstrap script can create/reset an admin and prints a generated password: [bootstrap-supabase.ts](../scripts/bootstrap-supabase.ts#L7). | Use a supported Admin API, explicit project targeting and confirmation, production refusal by default, one-time secret delivery, forced reset, and MFA enrollment. |
| **SEC-P2-07** | CI runs compile/test/build and a narrow secret regex, but no dependency gate, SAST/CodeQL, image/SBOM scan, RLS suite, authorization matrix, or MCP scope test: [CI](../.github/workflows/ci.yml#L9). | Add mandatory security jobs and retain artifacts; make two-tenant authorization and migration tests release gates. |
| **SEC-P2-08** | `UNAUTHENTICATED` errors are not mapped to HTTP 401 by the shared API boundary: [api.ts](../src/lib/api.ts#L18). | Define one stable problem/error schema with correct 400/401/403/404/409/413/422/429/500 mappings and request IDs. |

### 3.5 P3 — Dependency and deployment defense in depth

#### SEC-P3-01 — Four dependency advisories and unstable declarations

`npm audit` reported two high advisories through `next -> sharp` and two moderate advisories through `@modelcontextprotocol/sdk -> @hono/node-server`. Current exposure is constrained: Curve has no image-processing upload path, and the cited Hono path issue is Windows-specific while the container is Alpine. They remain release-tracked supply-chain debt.

- **GitHub Advisory Database — sharp memory corruption:** [https://github.com/advisories/GHSA-f88m-g3jw-g9cj](https://github.com/advisories/GHSA-f88m-g3jw-g9cj)
- **GitHub Advisory Database — @hono/node-server path traversal:** [https://github.com/advisories/GHSA-frvp-7c67-39w9](https://github.com/advisories/GHSA-frvp-7c67-39w9)

All direct dependencies are declared as `latest` in [package.json](../package.json#L17), while the lockfile pins the actual install. Replace `latest` with reviewed exact or controlled-range versions, use Renovate/Dependabot for intentional upgrades, record license/install-script/runtime-impact review, and fail CI according to a documented advisory exception policy.

#### SEC-P3-02 — Mutable images and incomplete pod confinement

Kubernetes manifests use `latest` tags and omit pod/container `securityContext`, read-only root filesystems, capability drops, seccomp, service-account token disabling, worker probes, and NetworkPolicies. The Docker runtime already uses a non-root user, and both deployments define CPU/memory requests and limits; these controls should be retained: [Dockerfile](../Dockerfile#L13), [web deployment](../deploy/k8s/web.yaml#L13), [worker deployment](../deploy/k8s/worker.yaml#L13).

Pin images by digest, sign and attest builds, generate an SBOM, apply the Kubernetes Restricted security standard, and restrict web/worker/database/integration egress separately. Add explicit `*.pem`, `*.key`, `*.p12`, and comparable certificate/private-key patterns to `.dockerignore`. Reference: **Kubernetes — Pod Security Standards** ([https://kubernetes.io/docs/concepts/security/pod-security-standards/](https://kubernetes.io/docs/concepts/security/pod-security-standards/)).

### 3.6 Existing positive controls

- No unsafe Prisma raw-query API use was found; reviewed dynamic SQL uses parameterized Prisma/`pg` values.
- No `dangerouslySetInnerHTML` or confirmed current raw-HTML injection sink was found.
- GitLab comparison uses constant-time equality; Slack uses HMAC and timestamp rejection: [signatures.ts](../src/modules/integrations/signatures.ts#L3).
- The Kanban transition path validates access, version, workflow edge, WIP, override role/reason, and uses a serializable transaction: [repository](../src/modules/kanban/infrastructure/postgres-repository.ts#L229).
- `.dockerignore` excludes `.env*`, Git history, dependencies, and build output from the image context: [.dockerignore](../.dockerignore#L1).

## 4. Product opportunities

### 4.1 P0 — Establish the trustworthy daily loop

#### PROD-P0-01 — Replace seeded shell behavior with persistent application services

**Functional specification.** Persist issue create/read/update/comment, allowed state transition, project/initiative association, search, and dashboard drill-through. Use authenticated workspace/team context discovered from the database. Remove all hard-coded demo IDs from the application UI.

**Technical specification.** Add a shared command/query layer over Prisma repositories. UI, REST, MCP, Slack, and future agent adapters call these services. Use cursor pagination, optimistic versions, validated Zod contracts, audit/outbox writes, and stable error codes. Standard issue state changes call the same transition service as the Kanban board.

**Reasoning.** This converts the visible product from a demonstration into a system of record and removes divergent rules between ordinary issues and Kanban flow.

#### PROD-P0-02 — Make every displayed state truthful

Replace hard-coded dashboard values, client-generated history, static “Connected” integrations, and fake mutation success with explicit live/empty/unavailable states. Add source timestamp, data-quality status, and drill-through to underlying records.

**Reasoning.** Product leaders will make capacity, release, and risk decisions from these screens. A clear unavailable state is operationally safer than representative data presented as current.

#### PROD-P0-03 — Complete the worker as a recoverable runtime

The repository defines `pollOutboxOnce`, but no process invokes it. It contains no worker Dockerfile/process entrypoint; the manifest references `curve-worker:latest` without a command, so the worker image and executable behavior are not reproducible from this repository. Most handlers only log: [outbox.ts](../workers/outbox.ts#L43), [worker deployment](../deploy/k8s/worker.yaml#L11), [worker handlers](../workers/index.ts#L4).

Implement a separate worker entrypoint with graceful shutdown, readiness, heartbeat, bounded concurrency, and per-handler retry policy. Change `claim_outbox_events` so expired `processing` leases can be reclaimed; make metric writes replace deterministic buckets rather than increment on retry; add scheduled SLE/blocker/staleness scans.

**Reasoning.** Without this, transitions can succeed while projections, notifications, and metrics never become current or become duplicated after retries.

#### PROD-P0-04 — Add operational proof

Build:

- Postgres integration tests for atomic issue/transition/activity/audit/outbox writes;
- ten concurrent transitions competing for one WIP slot;
- fresh/install-upgrade migration parity;
- two-workspace RLS and authorization matrices;
- browser E2E for login, issue CRUD, drag rollback, override, search, and dashboard reconciliation;
- keyboard/screen-reader tests;
- load tests against 10,000 issues and forecast limits.

**Reasoning.** Current unit tests prove calculation behavior but not the database, authorization, browser, or contention claims that make Curve's differentiator trustworthy.

### 4.2 P1 — UX and UI opportunities

#### One contextual action kernel

Define a reusable `ActionDefinition`:

```ts
type ActionDefinition<TContext, TInput> = {
  id: string;
  label: string;
  shortcut?: string;
  input: ZodSchema<TInput>;
  isVisible(context: TContext): boolean;
  isEnabled(context: TContext): { enabled: boolean; reason?: string };
  execute(context: TContext, input: TInput): Promise<ActionResult>;
  optimistic?: OptimisticPolicy;
};
```

Buttons, inline editing, right-click menus, multi-select, the command palette, REST, MCP, Slack, and agents should expose the same action IDs and permission decisions. Add undo where the command is safely reversible; otherwise offer an explicit compensating action.

**High-leverage effect.** One action grammar removes inconsistent status menus and makes keyboard speed, AI use, and auditability emerge from the same implementation.

#### Durable views and filters

Make a view the reusable query product behind list, board, roadmap, dashboards, review agendas, exports, stakeholder updates, and AI retrieval. A view should persist:

- entity type, scope, filter AST, sort, group, layout, visible fields, and density;
- owner, private/team/workspace visibility, favorites, and contextual project/team placement;
- subscription outcomes and notification destination;
- base version plus temporary URL overrides.

Use route-controlled issue drawers so selection, filter, scroll position, and creation drafts survive navigation and browser history.

#### Interface refinements

- Add compact/comfortable density and allow field selection without losing semantic labels.
- Rank project, assignee, label, environment, and view pickers by context, membership, recency, and active status.
- Show queue versus active state through shape/text/icon as well as color.
- Make empty/loading/error/permission/estimated-data states intentional and action-oriented.
- Preserve keyboard focus after optimistic rollback and announce exact WIP/SLE failure reasons.
- Keep human accountable owner visually distinct from an executing agent session.
- Merge duplicate context—comments, links, customer evidence, agent runs, Slack threads—not just issue status.

### 4.3 P1 — Product-management opportunities

#### Demand Inbox -> replenishment -> commitment

Create a unified pre-commitment intake lifecycle:

```text
Source evidence -> Demand Inbox -> accept / duplicate / decline / snooze
                -> replenishment eligibility and rank
                -> capacity-aware pull -> commitment
```

Store source, customer/segment, requested outcome, expected value, risk, due date, duplicate link, decision, actor, and reason. Accepted demand becomes a replenishment candidate; it does not automatically become committed WIP.

#### Complete project and initiative workspaces

Each project should provide an overview, brief, outcome measures, milestones, attached issue views, dependencies, risks, decisions, resources, architecture links, release evidence, latest update, and update history. Initiatives should roll these signals up without losing the underlying source records.

Add expected update cadence and calculate staleness from:

- time since the latest update;
- material scope/status changes since that snapshot;
- WIP/SLE deterioration;
- blocker/dependency age;
- agent, CI, deployment, reliability, and incident findings.

#### Customer and discovery evidence

Add `Customer`, `CustomerRequest`, `Evidence`, `Opportunity`, and typed links to issues/projects. Preserve quotes and source citations, consent/retention classification, importance, segment, and recurring theme. Use evidence volume as one signal, never as an automatic priority score.

#### Contextual analytics

Place real-time metrics beside every saved view rather than isolating analytics in a separate destination. Cards and charts must use the exact same filter/query contract, provide accessible tables/CSV, and deep-link to the contributing issues.

### 4.4 P1 — System performance opportunities

| Finding | Impact | Recommendation |
|---|---|---|
| Production `getPrisma()` creates a new client when the global is empty but only caches it outside production: [db.ts](../src/lib/db.ts#L8). | Repeated clients can exhaust PostgreSQL connections under server runtime reuse. | Use one process-level singleton in all environments, external pooling where appropriate, explicit disconnect only in scripts, and pool telemetry. |
| Board reads load all team issues, transitions, and 90 days of metrics, then repeatedly filter in memory: [repository](../src/modules/kanban/infrastructure/postgres-repository.ts#L125). | Latency and memory grow with team history. | Create indexed board summary queries/projections; fetch current items and capacity in bounded SQL; paginate lanes; retrieve history only for requested charts. |
| Metrics repeatedly filter transitions and policies for each flow run: [repository](../src/modules/kanban/infrastructure/postgres-repository.ts#L140). | O(runs x transitions/policies) behavior harms year-range analytics. | Derive state intervals once, aggregate daily/hourly in idempotent projections, and query percentiles in SQL/materialized datasets. |
| UI refetches both board and metrics after each transition: [kanban-flow.tsx](../src/components/kanban-flow.tsx#L39). | Extra round trips and layout churn reduce perceived speed. | Return authoritative issue+capacity+affected metric deltas, reconcile optimistically, and invalidate history asynchronously. |
| Forecasts run synchronously with up to 50,000 simulations over long horizons: [forecast.ts](../src/modules/kanban/domain/forecast.ts#L30). | CPU-heavy requests can block web concurrency. | Enforce a synchronous budget; execute larger forecasts in workers; cache by dataset version and deterministic input hash. |

Performance acceptance targets should retain the documented gates: board p95 <= 800 ms, transition p95 <= 700 ms under normal contention, current metrics p95 <= 1.5 s, one-year charts p95 <= 2 s, worker lag <= 30 s, and cached forecast p95 <= 250 ms.

### 4.5 Integration opportunities

Complete one deep GitLab + Slack vertical slice before adding connector breadth:

- durable inbound event receipt, replay protection, normalized event model, health, cursor, and dead-letter UI;
- issue/merge-request/commit/pipeline/deployment association;
- optional branch/MR automation governed by project rules;
- Slack thread linking, action authorization, notification subscriptions, and self-noise suppression;
- secret rotation, minimum scopes, connection owner, last success/failure, and test action;
- outbound delivery through transactional outbox with idempotent provider keys.

## 5. Persona perspectives

### 5.1 CPO/CTO

**Current need.** A trustworthy relationship among strategic outcomes, product demand, delivery capability, architecture/reliability risk, investment decisions, and release confidence.

**Highest-value surfaces.** Initiative/project health with source-cited updates; capability and demand trends; release confidence; architecture/risk view; decision and experiment history; audience-specific reporting.

**Failure to avoid.** Portfolio status derived from manually chosen colors or synthetic metrics without drill-through.

**Success measure.** A leader can answer “what changed, why, what is at risk, what decision is needed, and what evidence supports it?” from one snapshot.

### 5.2 Team lead

**Current need.** Control intake, rank replenishment, preserve WIP discipline, unblock work, understand dependencies, and run reviews without maintaining parallel spreadsheets or Slack summaries.

**Highest-value surfaces.** Demand Inbox; eligible pull order; oldest/SLE-risk work; blocker ownership/escalation; dependency handoffs; review agenda and follow-up actions; capacity signals.

**Failure to avoid.** Dashboards that diagnose flow but do not provide the next operational action.

**Success measure.** The team lead can run replenishment and daily flow review directly from Curve, with each decision persisted and reproducible.

### 5.3 Developer

**Current need.** A fast issue loop with clear acceptance criteria, code/CI/deployment context, few clicks, stable navigation, and agents that work inside the configured development environment.

**Highest-value surfaces.** Keyboard-first action system; relevant pickers; issue drawer preserving context; branch/MR/pipeline evidence; local/remote agent sessions; human approval checkpoints; architecture and runtime context attached to work.

**Failure to avoid.** An agent returning a success message without a durable commit, diff, test result, or system-state change.

**Success measure.** A developer can move from an issue to a tested reviewable change and back to verified delivery evidence without reconstructing context across tools.

## 6. Comparison with Linear

### 6.1 Strategic comparison

Curve's defensible product position is **Linear-level interaction quality with differentiated, first-class Kanban flow governance**. The implemented Kanban model goes deep on transactional WIP limits, commitment/delivery evidence, SLE aging, classes of service, replenishment, forecasts, reviews, and improvement experiments. Linear's official experience currently demonstrates a more complete daily work loop: consistent actions, durable views, triage, project communication, customer evidence, code integrations, contextual insights, and embedded agents/coding sessions.

Linear describes a consistent action model across buttons, contextual menus, keyboard shortcuts, multi-select, and command menus in **Linear Docs — Concepts** ([https://linear.app/docs/conceptual-model](https://linear.app/docs/conceptual-model)). Its official documentation also treats views, triage, projects, milestones, dependencies, timelines, customer requests, insights, and structured updates as connected parts of the daily experience:

- **Linear Docs — Custom Views:** [https://linear.app/docs/custom-views](https://linear.app/docs/custom-views)
- **Linear Docs — Filters:** [https://linear.app/docs/filters](https://linear.app/docs/filters)
- **Linear Docs — Triage:** [https://linear.app/docs/triage](https://linear.app/docs/triage)
- **Linear Docs — Projects:** [https://linear.app/docs/projects](https://linear.app/docs/projects)
- **Linear Docs — Project milestones:** [https://linear.app/docs/project-milestones](https://linear.app/docs/project-milestones)
- **Linear Docs — Project dependencies:** [https://linear.app/docs/project-dependencies](https://linear.app/docs/project-dependencies)
- **Linear Docs — Timeline:** [https://linear.app/docs/timeline](https://linear.app/docs/timeline)
- **Linear Docs — Customer requests:** [https://linear.app/docs/customer-requests](https://linear.app/docs/customer-requests)
- **Linear Docs — Insights:** [https://linear.app/docs/insights](https://linear.app/docs/insights)
- **Linear Docs — Initiative and project updates:** [https://linear.app/docs/initiative-and-project-updates](https://linear.app/docs/initiative-and-project-updates)

### 6.2 Capability comparison

| Area | Official Linear experience | Curve today | Curve's high-leverage move |
|---|---|---|---|
| Issues | Fast contextual creation, keyboard workflows, consistent actions, durable entity lifecycle | Polished shell, but standard create/edit/comment/status behavior is local | Persistent work core plus one action kernel |
| Views | Saved/custom views, filters, contextual placement, sharing, favorites | `SavedView` schema exists; working view/filter product is absent | Make views the common query primitive for every layout/report/agent |
| Intake | Explicit triage with accept, duplicate, decline, snooze and routing | A Triage state and Kanban replenishment exist, without a general demand lifecycle | Join triage decisions to replenishment and capacity-aware pull |
| Projects | Outcome-oriented project pages, milestones, dependencies, resources, updates | Schema and static visualizations, without complete project workspace | Project operating page with evidence, health, updates, risks, architecture, delivery |
| Initiatives | Strategic grouping and update-driven rollups | One-level seeded cards/timeline | Nested outcomes and source-grounded rollups |
| Analytics | Contextual insights in filtered work views | Deeper flow concepts, but dashboard split and synthetic datasets | Reuse one exact query model beside every view |
| Integrations | Git/Slack lifecycle embedded in work | Signature checks and placeholder settings/handlers | Complete a durable GitLab+Slack vertical slice |
| AI | Agents in workspace context and secure coding sessions routed through Claude Code or Codex | Canned proposal API and partially stubbed MCP | Governed agent execution linked to issue, environment, artifacts, approvals |
| Administration | Private teams, audit, scoped access and enterprise lifecycle controls | Roles/RLS exist; policy defects and placeholder settings remain | Make access lifecycle and audit an operational product surface |

Linear's official documentation states that Linear starts a secure coding session through Claude Code or Codex, drafts a pull request, and adds a diff for review: **Linear Docs — Coding sessions** ([https://linear.app/docs/coding-sessions](https://linear.app/docs/coding-sessions)). Linear also documents agent behavior and MCP separately: **Linear Docs — AI Agents** ([https://linear.app/docs/agents-in-linear](https://linear.app/docs/agents-in-linear)); **Linear Docs — MCP** ([https://linear.app/docs/mcp](https://linear.app/docs/mcp)).

### 6.3 Subtle improvements with disproportionate leverage

1. **Use one action definition everywhere.** The user learns an operation once; engineering implements authorization, confirmation, optimistic behavior, audit, and error handling once.
2. **Make every filter temporary until saved.** Encode ad hoc state in the URL; save it as a named view only when users choose persistence.
3. **Preserve place.** Open issues as route-controlled drawers over a list/board and retain selection, scroll, filter, draft, and back-button behavior.
4. **Rank pickers contextually.** Put active, team-overlapping, recently used entities first instead of alphabetical-only lists.
5. **Treat update absence as a signal.** Combine time staleness with changed scope, flow deterioration, blocker age, deployment state, and agent/runtime findings.
6. **Separate accountable owner and executing agent.** Agent delegation is visible without transferring human accountability.
7. **Merge duplicate context.** Preserve source identifiers and associate comments, requests, files, code links, agent runs, and Slack threads with the canonical record.
8. **Subscribe to outcomes.** Notify on enter/commit/SLE warning/block/escalation/complete/update-overdue, with self-action suppression.
9. **Retire teams instead of deleting history.** Make a retired team read-only while preserving projects, flow runs, reviews, and audit evidence.
10. **Put flow governance inside ordinary work.** WIP, SLE, commitment, replenishment, and class decisions should appear in the standard issue/list/project experience, not require a separate Kanban destination.

## 7. Future capability design

### 7.1 Governed coding-agent execution from Curve

#### User experience

From an issue, a user selects **Delegate to agent**, chooses an approved provider/environment, reviews a generated task packet, and starts a session. Curve streams state, questions, commands, tests, diffs, costs, and artifacts. The human can answer a question, approve a privileged step, stop the run, request another iteration, or create a review request/merge request.

The issue retains a human accountable owner. Agent sessions are separately identified as execution delegates.

#### Persistence

- `AgentProviderConnection`: Codex, Claude Code, Devin, or internal adapter; workspace scope and health.
- `AgentEnvironment`: repository, base branch, working directory, runtime image, tools, secret policy, network policy, and budget.
- `AgentRun`: issue, actor, provider, environment, task-packet version, state, start/end, cost, token/compute use.
- `AgentRunEvent`: append-only logs, questions, approvals, tool calls, checkpoints, and outcomes.
- `AgentArtifact`: branch, commit, patch, test report, screenshot, architecture change, review URL, deployment evidence.
- `AgentApproval`: requested capability, risk, approver, decision, reason, expiry.
- `ExecutionPolicy`: allowed repositories/commands/domains, maximum time/cost, required reviewers, and forbidden deployment operations.

State machine:

```text
queued -> provisioning -> running -> awaiting_input / awaiting_approval
       -> completed / failed / cancelled / expired
```

#### Control plane

- Create an immutable, citation-bearing task packet from issue, acceptance criteria, comments, related decisions, architecture links, repository guidance, and current code revision.
- Isolate each run in a branch/worktree/container or approved remote environment.
- Use short-lived repository tokens and a secret broker; never include raw secrets in prompts or stored logs.
- Apply egress allowlists, CPU/time/cost quotas, command policies, and immutable audit events.
- Require explicit human approval for credential access, external writes, PR creation where policy requires it, merge, deployment, destructive database work, or scope expansion.
- Verify completion from artifacts: clean diff, tests, static analysis, review URL, and exact commit—not from agent prose.

This direction should interoperate with Linear's current category while differentiating through Curve's policy, architecture, flow, and review context. Official reference: **Linear Docs — Coding sessions** ([https://linear.app/docs/coding-sessions](https://linear.app/docs/coding-sessions)).

### 7.2 Architecture intelligence and C4 association

#### Capability

Build a versioned architecture graph from repository code, OpenAPI, Prisma, Kubernetes/IaC, integration configuration, and optionally runtime telemetry. Generate C4 System Context, Container, and Component views, with every node/edge linked to source evidence and revision.

Models:

- `ArchitectureSnapshot`, `ArchitectureComponent`, `ArchitectureRelationship`;
- `ArchitectureEvidence` with source URI, revision, line/range, extractor, and confidence;
- `ArchitectureDecision` linked to documents, issues, projects, and policy versions;
- `IssueArchitectureLink` with relationship type: changes, depends_on, risks, owns, validates;
- `ArchitectureReview` with findings, severity, owner, status, and generated work.

The LLM may propose classifications and explain diagrams. Deterministic parsers and explicit evidence should establish the graph. Every generated diagram displays snapshot revision and confidence, and users can correct components/relationships without losing source history.

Reference: **The C4 model for visualising software architecture** ([https://c4model.com/](https://c4model.com/)).

### 7.3 Uptime, execution-thread, failure-path, and threat modeling

#### Availability model

Use the architecture dependency graph to model service objectives, redundancy, common-cause failures, retry/timeouts, queue durability, recovery time, recovery point, and degraded modes. Keep probability and availability calculations deterministic. Use an LLM to extract candidate assumptions, missing evidence, and narrative explanations; require a human to approve assumptions before treating results as governed evidence.

Outputs:

- critical dependency paths and single points of failure;
- expected availability range under documented assumptions;
- failure-mode and recovery table;
- SLO/error-budget risk tied to releases/projects;
- proposed resilience tasks and validation experiments.

#### Execution/thread topology

Model synchronous calls, asynchronous jobs, queue fan-out, retries, locks, database transactions, human/agent approvals, and eventual-consistency boundaries as end-to-end execution threads across the architecture. Combine the static graph with distributed traces to expose critical paths, unbounded fan-out, lock contention, retry amplification, missing correlation, and backpressure gaps. Let users select an issue, release, request, webhook, or agent run and see the expected versus observed thread through every component. Use trace/span evidence as the authority and an LLM to explain anomalies or propose experiments. Reference: **OpenTelemetry — Traces** ([https://opentelemetry.io/docs/concepts/signals/traces/](https://opentelemetry.io/docs/concepts/signals/traces/)).

#### Threat model

Generate data-flow/trust-boundary diagrams from the same snapshot, then apply STRIDE-style questions to identities, data stores, processes, integrations, and agent tool boundaries. Each finding includes evidence, precondition, plausible actor, impact, mitigation, verification test, owner, and linked task. LLM output remains a review candidate, not an automatic security conclusion.

Reference: **Microsoft — Threat Modeling Security Fundamentals** ([https://learn.microsoft.com/en-us/azure/security/develop/threat-modeling-tool](https://learn.microsoft.com/en-us/azure/security/develop/threat-modeling-tool)).

### 7.4 Screenshot-to-improvement loop

Create a versioned `UIEvidence` record containing route, viewport, browser, environment, commit, feature flags, user role, accessibility snapshot, screenshot, and optional annotated region.

Flow:

1. Browser automation captures the current state from a reproducible scenario.
2. Product/design or an authorized UI-review agent annotates a region and records the desired outcome.
3. Curve creates a grounded issue with before-state evidence, component/route ownership, and acceptance criteria.
4. A coding agent implements the change in an isolated environment.
5. CI reruns the scenario and stores after screenshots, DOM/accessibility diffs, visual diffs, tests, and commit.
6. A human reviews the exact evidence and accepts, requests changes, or rejects the result.

Add masking policies for personal data, tokens, customer content, and other sensitive screen regions. Treat screenshot contents as untrusted agent input and apply the same data-retention/access rules as the linked project.

### 7.5 Periodic stakeholder updates and PDF delivery

Create immutable `ReportSnapshot`, `ReportTemplate`, `ReportSection`, and `ReportDelivery` entities. Build reports only from a frozen metric/query snapshot and source entity IDs, and render statements with links/citations back to Curve.

Audience modes:

- **Executive:** outcome progress, confidence, upcoming releases, material blockers/risks, decisions required.
- **Product leadership:** initiative/project movement, customer evidence, scope changes, product experiments.
- **Engineering leadership:** WIP/SLE, dependencies, architecture/reliability/security findings, release readiness.
- **Team:** completed work, next pull candidates, blockers, owners, review actions.

Workflow:

```text
schedule -> freeze data -> draft narrative -> validate totals/citations
         -> render PDF preview -> human approval -> Slack/email delivery
         -> delivery receipt/retry -> immutable history
```

Use the outbox with a unique recipient/template/snapshot key so retries send once. Allow opt-out, distribution-list authorization, retention policy, redaction preview, and delivery audit. Slack and email messages should link to the stable report and include a concise audience-specific summary.

### 7.6 Additional agentic capabilities

- **Backlog hygiene agent:** finds likely duplicates, stale work, missing acceptance criteria, invalid links, and dependency-readiness gaps; proposes changes for confirmation.
- **Replenishment advisor:** recommends the next candidate with an explanation of class, rank, capacity, dependency, SLE, value, and risk.
- **Release-readiness agent:** assembles MR, CI, deployment, flag, migration, observability, incident, rollback, and approval evidence.
- **Discovery synthesizer:** clusters interviews, requests, support messages, and product feedback into evidence-cited opportunity candidates.
- **Flow coach:** suggests WIP/SLE/policy experiments, quantifies current evidence, and creates only a draft policy version for manager review.
- **Incident-to-work agent:** converts incident timelines and telemetry into contributing factors, remediation tasks, architecture links, and verification follow-ups.

## 8. Prioritized implementation plan for AI execution

The implementation agent should work in small end-to-end vertical slices. Each slice starts with failing domain/contract/integration tests, applies an explicit forward-compatible migration where needed, implements the application service, then connects REST/MCP/UI/worker adapters. Completion requires observable persisted behavior rather than a screen or placeholder response.

### P0.0 — Security boundary and database invariants

**Deliverables**

1. Validated production environment schema and fail-closed auth.
2. Central actor/account/domain resolver and authorization service with team roles.
3. Correct RLS enable/force/grants and entity-specific policies.
4. Tenant-aware references and idempotency binding.
5. Split workload secrets/roles; request, body, and compute limits.
6. Two-tenant authorization and clean-install/upgrade migration tests in CI.

**Exit criteria**

- No request obtains a demo actor in production.
- Every API/MCP route requires an authenticated identity and correct resource scope.
- Fresh/upgrade databases pass identical RLS tests.
- Web cannot access worker-only AI/integration credentials.

### P0.1 — Persistent work-management core

**Deliverables**

1. Authenticated workspace/team/workflow discovery; remove all hard-coded IDs.
2. Persistent issue/list/detail/comment/search vertical slice.
3. Persistent project/initiative CRUD and detail foundations.
4. All status entry points routed through `TransitionIssueService`.
5. Stable error/problem schema, pagination, optimistic concurrency, audit/outbox.

**Exit criteria**

- Refreshing or using another browser shows the same committed state.
- REST, board, drawer, bulk action, MCP, and Slack produce identical transition decisions.
- No production route imports seed data.

### P0.2 — Worker, truth, and operational gates

**Deliverables**

1. Executable outbox worker with recovery, idempotency, dead letters, health, and schedules.
2. One process-level Prisma client in production, bounded pool configuration, and pool saturation telemetry.
3. Exact board/metric/chart query model and data-quality labels.
4. Real integration status and webhook receipt/replay.
5. E2E, accessibility, Postgres concurrency, RLS, load, dependency, SAST, container, and secret gates.
6. Structured logs/metrics for transition, authorization, board, worker, forecast, and delivery.

**Exit criteria**

- Killing a worker after claim does not lose or duplicate an event.
- Dashboard totals reconcile exactly with drill-through data.
- Ten transitions competing for one slot produce exactly one success.
- Performance/security gates are automated release criteria.

### P1.0 — Unified interaction and query system

**Deliverables**

- Action registry, command palette, inline editing, contextual menus, multi-select, undo/compensation.
- URL-driven selection, filters, group/sort/layout, and route-controlled drawers.
- Durable saved views, visibility, favorites, contextual tabs, subscriptions, and exports.
- Relevance-ranked pickers and complete keyboard/screen-reader behavior.

**Exit criteria**

- Every action is available consistently across appropriate interaction surfaces.
- A saved view produces identical list, board, dashboard, export, report, and AI retrieval scopes.

### P1.1 — Product operating loop

**Deliverables**

- Demand Inbox/Triage integrated with replenishment.
- Project/initiative overview, milestones, dependencies, evidence, decisions, and structured updates.
- Customer/request/evidence domain and contextual insights.
- Deep GitLab+Slack integration, notifications, and delivery/replay controls.
- Team review/replenishment flow surfaced in the standard workspace.

**Exit criteria**

- A demand item can be traced from source and decision through replenishment, commitment, code, delivery, outcome, and update.
- A stakeholder update reproduces its metrics and source records.

### P2.0 — Agent execution control plane

**Deliverables**

1. Provider/environment/run/event/artifact/approval/execution-policy domain.
2. First Codex or Claude Code adapter operating in an isolated configured repository.
3. Evidence-verified task completion and human approval gates.

**Exit criteria**

- Every agent action has an actor, scope, environment, immutable event trail, cost, artifacts, and policy decision.
- No agent can merge, deploy, retrieve a new secret, or expand scope without an explicit permitted action/approval.
- A completed run resolves to an exact branch/commit/diff/test result rather than an agent-authored success message.

### P2.1 — Architecture graph and C4 association

Implement versioned architecture snapshots, evidence-backed components/relationships, issue associations, decisions, review findings, and C4 views. Exit when every generated node and edge retains a source/revision link and can be corrected without rewriting historical snapshots.

### P2.2 — Availability, execution-thread, and threat modeling

Add deterministic failure-path/availability calculations, trace-backed execution-thread topology, and evidence-backed trust-boundary/STRIDE review candidates. Exit when every assumption is explicit and approved, each finding links to its architecture snapshot or trace evidence, and remediation can become governed work.

### P2.3 — Screenshot-to-code evidence loop

Add reproducible UI evidence, region annotation, grounded task creation, isolated agent execution, CI after-state/visual/accessibility diffs, redaction, and human acceptance. Exit when an accepted change can be traced from before screenshot to exact commit and verified after evidence.

### P2.4 — Frozen stakeholder reports and delivery

Add immutable report snapshots, audience templates, citation validation, PDF preview, approval, and idempotent Slack/email delivery. Exit when every delivered statement and metric can be reproduced from its frozen source snapshot.

## 9. Recommended product metrics

### Trust and correctness

- unauthorized and cross-tenant request denial rate;
- percentage of API/MCP routes covered by authorization contract tests;
- projection reconciliation errors and worker duplicate/lost event count;
- synthetic/estimated/unavailable metric incidence;
- audit coverage for privileged commands.

### Adoption and workflow

- weekly active users by CPO/CTO, lead, and developer role;
- issues created, updated, transitioned, and completed through canonical services;
- saved-view creation/reuse and command-palette action rate;
- demand decision-to-commit time and commit-to-delivery time;
- SLE attainment, WIP violations/overrides, blocker age, and dependency handoff age.

### Product decision quality

- projects with current source-cited updates;
- update staleness and decision follow-through;
- requests/opportunities linked to delivered work and measured outcomes;
- forecast calibration by percentile;
- review actions completed by due date.

### Agentic effectiveness

- accepted agent changes and human rework rate;
- time from delegation to reviewable artifact;
- test/CI pass rate on first and final iteration;
- cost per accepted change and cancellation rate;
- policy/approval violations, secret-access requests, and security findings;
- architecture/screenshot/report outputs accepted versus corrected.

## 10. Final recommendation

Curve should retain governed Kanban as its differentiator and stop treating it as a separate advanced area. Commitment, capacity, SLE, replenishment, flow evidence, and review policy should become properties of the ordinary issue/project experience.

The correct sequence is:

1. make identity, authorization, RLS, secrets, and resource limits trustworthy;
2. make everyday work persistent and server-authoritative;
3. make workers, metrics, integrations, and audits operationally exact;
4. make the interface composable and fast through actions and views;
5. connect demand, strategy, delivery, evidence, and updates;
6. add agents as governed executors over that trustworthy substrate.

This sequencing gives Curve a credible path to the interaction quality users expect from Linear while establishing a more specific product identity: an evidence-backed product-development operating system that governs flow and connects strategic intent to implementation, architecture, runtime behavior, and stakeholder communication.

## 11. Primary external references

### Security and architecture

- NIST — Zero Trust Architecture, SP 800-207: [https://csrc.nist.gov/pubs/sp/800/207/final](https://csrc.nist.gov/pubs/sp/800/207/final)
- OWASP — Authorization Cheat Sheet: [https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html)
- OWASP — API Security Top 10 2023: [https://owasp.org/API-Security/editions/2023/en/0x11-t10/](https://owasp.org/API-Security/editions/2023/en/0x11-t10/)
- OWASP — CSRF Prevention Cheat Sheet: [https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html](https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html)
- PostgreSQL — Row Security Policies: [https://www.postgresql.org/docs/current/ddl-rowsecurity.html](https://www.postgresql.org/docs/current/ddl-rowsecurity.html)
- Kubernetes — Pod Security Standards: [https://kubernetes.io/docs/concepts/security/pod-security-standards/](https://kubernetes.io/docs/concepts/security/pod-security-standards/)
- C4 model — Visualising software architecture: [https://c4model.com/](https://c4model.com/)
- Microsoft — Threat Modeling Security Fundamentals: [https://learn.microsoft.com/en-us/azure/security/develop/threat-modeling-tool](https://learn.microsoft.com/en-us/azure/security/develop/threat-modeling-tool)
- OpenTelemetry — Traces: [https://opentelemetry.io/docs/concepts/signals/traces/](https://opentelemetry.io/docs/concepts/signals/traces/)

### Official Linear sources

- Linear Docs — Concepts: [https://linear.app/docs/conceptual-model](https://linear.app/docs/conceptual-model)
- Linear Docs — Create issues: [https://linear.app/docs/creating-issues](https://linear.app/docs/creating-issues)
- Linear Docs — Custom Views: [https://linear.app/docs/custom-views](https://linear.app/docs/custom-views)
- Linear Docs — Filters: [https://linear.app/docs/filters](https://linear.app/docs/filters)
- Linear Docs — Triage: [https://linear.app/docs/triage](https://linear.app/docs/triage)
- Linear Docs — Projects: [https://linear.app/docs/projects](https://linear.app/docs/projects)
- Linear Docs — Project milestones: [https://linear.app/docs/project-milestones](https://linear.app/docs/project-milestones)
- Linear Docs — Project dependencies: [https://linear.app/docs/project-dependencies](https://linear.app/docs/project-dependencies)
- Linear Docs — Timeline: [https://linear.app/docs/timeline](https://linear.app/docs/timeline)
- Linear Docs — Cycles: [https://linear.app/docs/use-cycles](https://linear.app/docs/use-cycles)
- Linear Docs — Customer requests: [https://linear.app/docs/customer-requests](https://linear.app/docs/customer-requests)
- Linear Docs — Insights: [https://linear.app/docs/insights](https://linear.app/docs/insights)
- Linear Docs — Initiative and project updates: [https://linear.app/docs/initiative-and-project-updates](https://linear.app/docs/initiative-and-project-updates)
- Linear Docs — Slack: [https://linear.app/docs/slack](https://linear.app/docs/slack)
- Linear Docs — API and Webhooks: [https://linear.app/docs/api-and-webhooks](https://linear.app/docs/api-and-webhooks)
- Linear Docs — Code Intelligence: [https://linear.app/docs/code-intelligence](https://linear.app/docs/code-intelligence)
- Linear Docs — AI Agents: [https://linear.app/docs/agents-in-linear](https://linear.app/docs/agents-in-linear)
- Linear Docs — Coding sessions: [https://linear.app/docs/coding-sessions](https://linear.app/docs/coding-sessions)
- Linear Docs — MCP: [https://linear.app/docs/mcp](https://linear.app/docs/mcp)
- Linear Docs — Private teams: [https://linear.app/docs/private-teams](https://linear.app/docs/private-teams)
- Linear Docs — Audit log: [https://linear.app/docs/audit-log](https://linear.app/docs/audit-log)
- Linear Docs — SCIM: [https://linear.app/docs/scim](https://linear.app/docs/scim)
- Linear — Security: [https://linear.app/security](https://linear.app/security)
