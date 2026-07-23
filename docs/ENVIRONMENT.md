# Curve environment and operations

Curve promotes the same immutable container from staging to production. Each environment has separate AWS, Supabase, Google OAuth, GitLab, and Slack credentials.

## Configuration ownership

| Variable | Visibility | Owner | Rotation |
| --- | --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Browser-safe | Platform | When the Supabase project changes |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Browser-safe, RLS-protected | Platform | Supabase key rotation |
| `NEXT_PUBLIC_APP_URL` | Browser-safe canonical origin | Platform | When the public application origin changes |
| `DATABASE_URL_WEB`, `DATABASE_URL_WORKER`, `DATABASE_URL_MIGRATION`, `DIRECT_URL` | Server only | Database; web/worker URLs use non-owner roles | Quarterly and after exposure |
| `CURVE_RUNTIME_ROLE` | Server and worker | Connection application identity (`web`, `worker`, or `migration`) | When process topology changes |
| `DB_POOL_MAX`, `DB_POOL_IDLE_TIMEOUT_MS`, `DB_POOL_CONNECTION_TIMEOUT_MS` | Server and worker | PostgreSQL pool bounds and connection timeouts | On capacity changes |
| `DB_POOL_SATURATION_PERCENT`, `DB_TELEMETRY_INTERVAL_MS` | Server and worker | Active-connection saturation threshold and aggregate telemetry reporting interval | On observability or capacity changes |
| `DB_TRANSACTION_MAX_WAIT_MS`, `DB_TRANSACTION_TIMEOUT_MS`, `DB_TRANSACTION_RETRY_LIMIT` | Server and worker | Transaction budgets and serialization retry policy | On contention changes |
| `DB_SLOW_QUERY_MS`, `OBSERVABILITY_SLOW_REQUEST_MS` | Server and worker | Structured slow-operation telemetry thresholds | When performance targets change |
| `WORKER_ID`, `WORKER_HEARTBEAT_FILE` | Worker only | Unique lease owner identity and workload probe state | Per worker instance/deployment |
| `WORKER_POLL_INTERVAL_MS`, `WORKER_BATCH_SIZE`, `WORKER_CONCURRENCY` | Worker only | Bounded claim and execution throughput | On queue capacity changes |
| `WORKER_LEASE_SECONDS`, `WORKER_MAX_ATTEMPTS`, `WORKER_SHUTDOWN_GRACE_MS`, `WORKER_SCHEDULE_INTERVAL_MS` | Worker only | Lease recovery, retry exhaustion, graceful drain, and scheduled-scan timing | On worker reliability policy changes |
| `CURVE_USER_REQUESTS_PER_MINUTE`, `CURVE_WORKSPACE_REQUESTS_PER_MINUTE`, `CURVE_INTEGRATION_REQUESTS_PER_MINUTE` | Server | Durable per-user, per-workspace, and per-integration request ceilings; source-IP ceilings are enforced at the request boundary | When traffic policy changes |
| `SUPABASE_SERVICE_ROLE_KEY` | Server only | Platform security | Quarterly and after exposure |
| `APP_ENCRYPTION_KEY` | Server only, KMS managed | Security | Annual cryptographic rotation |
| `GITLAB_WEBHOOK_SECRET` | Server only | Integrations | Quarterly and after exposure |
| `GITLAB_WEBHOOK_WORKSPACE_ID` | Server only | Integrations | When the receiving workspace changes |
| `SLACK_SIGNING_SECRET`, `SLACK_BOT_TOKEN` | Server only | Integrations | Quarterly and after exposure |
| `SLACK_WEBHOOK_WORKSPACE_ID` | Server only | Integrations | When the receiving workspace changes |
| `OPENAI_API_KEY` | Worker only | AI platform | Quarterly and after exposure |
| `CURVE_DEMO_MODE` | Server only, development/test only | Platform | Disabled in production; use only for isolated fixture review |
| `CURVE_DEMO_USER_ID`, `CURVE_DEMO_WORKSPACE_ID`, `CURVE_DEMO_ROLE` | Development/test only | Local developer | Explicit fixture identity for each demo process |
| `KANBAN_PERSISTENCE_MODE` | Server only | Platform | Deployment configuration |
| `KANBAN_FLOW_ENABLED`, `KANBAN_WIP_ENFORCEMENT_ENABLED` | Server only | Product operations | Controlled rollout |
| `CURVE_WEB_IMAGE_DIGEST`, `CURVE_WORKER_IMAGE_DIGEST` | Release pipeline only | Platform | Every image release |

Production secrets are injected from AWS Secrets Manager. They never enter images, browser bundles, source control, logs, or build arguments.

## Workload validation contracts

Every workload validates its own environment before serving requests, polling work, or connecting with migration privileges:

| Workload | Required production configuration | Explicitly excluded |
| --- | --- | --- |
| Web | `NEXT_PUBLIC_APP_URL`, Supabase URL/publishable key, `APP_ENCRYPTION_KEY`, `DATABASE_URL_WEB`, Postgres persistence | Worker agent paths and migration credentials |
| Worker | `DATABASE_URL_WORKER`, Postgres persistence; all three agent path variables when the command adapter is enabled | Browser authentication and migration credentials |
| Migration/bootstrap | `DATABASE_URL_MIGRATION` or `DIRECT_URL` | Web and worker runtime credentials |
| Local demo | `CURVE_DEMO_MODE=true`, demo persistence, and all three explicit demo identity variables | Production mode |

Production web and worker database URLs must identify a non-owner role. Each production workload also rejects credentials owned by another role, including migration credentials in the web/worker workloads and browser or provider credentials in migration jobs. Configuration failures expose only stable field names to operators; HTTP responses and logs never include credential values. Run the checked-in contract verifier after changing an environment key or workload manifest:

```bash
npm run env:validate
```

In production, `DATABASE_URL_WEB` and `DATABASE_URL_WORKER` must target either a direct connection or a managed session-mode pooler because Curve applies and clears RLS claims on one checked-out session. Transaction-mode poolers require every claim and protected query to share an explicit database transaction and are not compatible with the current request-context adapter. `DATABASE_URL_MIGRATION` remains a direct session connection. Size `DB_POOL_MAX` against the database connection budget multiplied by the maximum web and worker replica counts. Curve owns one bounded driver pool per process and never creates request-scoped Prisma clients.

Kubernetes uses separate secret objects for each workload. `curve-web-runtime` may contain only browser configuration, `DATABASE_URL_WEB`, application encryption, and web-facing integration verification values. `curve-worker-runtime` may contain only `DATABASE_URL_WORKER`, worker-side integration/provider credentials, and worker paths. Migration/bootstrap jobs use separate short-lived `curve-migration-runtime` and `curve-bootstrap-runtime` secrets; they are not mounted by either deployment. Release manifests must be rendered with immutable image references before apply; the checked-in `release` tag is a local base that `npm run k8s:render` replaces with a validated digest.

Render and apply a release only after the image registry has produced both digests:

```bash
CURVE_WEB_IMAGE_DIGEST=sha256:<64-lowercase-hex> \
CURVE_WORKER_IMAGE_DIGEST=sha256:<64-lowercase-hex> \
npm run k8s:render | kubectl apply -f -
```

## Runtime database roles and RLS claims

`DATABASE_URL_WEB` and `DATABASE_URL_WORKER` must use login roles that are not table owners and do not have `BYPASSRLS`. `DATABASE_URL_MIGRATION`/`DIRECT_URL` is reserved for schema changes. The deployment must provision the `curve-web` and `curve-worker` roles (or the underscore equivalents) with only the required schema/table/sequence privileges before applying the runtime RLS migration.

For every authenticated web request, Curve sets the actor and active workspace claims on the same pooled PostgreSQL connection before Prisma evaluates a query. Worker claims come from the server-owned outbox workspace ID. The migration grants the claim/helper functions and creates workspace policies for whichever supported runtime role names exist; absent roles are not silently created. A role without a valid claim sees no tenant rows.

## Release order

1. Back up and rehearse the database migration in staging.
2. Run `npm run db:migrations:verify` and `npm run db:migrations:plan`, then apply the canonical stream described in [Database migrations](DATABASE-MIGRATIONS.md). The stream is the three immutable Prisma foundation migrations followed by ordered Supabase forward migrations.
3. Deploy workers, then the web service with rolling updates and zero unavailable replicas.
4. Verify health, authentication, authorization denials, create/update flow, queue lag, and integration signatures.
5. Enable `KANBAN_FLOW_ENABLED` in observation mode, validate team policies and data quality, then let each manager activate enforcement.
6. Enable GitLab, Slack, and AI feature flags after core work management is healthy.

## Rollback

Deploy the previous immutable image. Prefer forward-fix migrations; for a destructive or incompatible migration, restore from the rehearsed point-in-time recovery plan. Integration and AI features can be disabled independently while core issue management remains available.

## Local development

Copy `.env.example` to `.env.local`, create a development Supabase project, configure the Google OAuth callback, and set `DATABASE_URL`. Then run:

```bash
npm install
npm run prisma:generate
npm run dev
```

Set `KANBAN_PERSISTENCE_MODE=demo` for isolated interface review. Use `KANBAN_PERSISTENCE_MODE=postgres` for application-service writes, immutable transition history, metrics, reviews, notifications, and forecasts.

Set `CURVE_DEMO_MODE=true` only for an isolated development or test process that intentionally uses fixture identity. Also set `CURVE_DEMO_USER_ID`, `CURVE_DEMO_WORKSPACE_ID`, and `CURVE_DEMO_ROLE`; Curve does not synthesize a fallback administrator. Production rejects demo mode before the web or worker workload starts.

`GET /api/health` is a configuration-independent liveness probe and returns only the liveness state. `GET /api/health/ready` validates the web contract and database reachability, returning a stable failure code without configuration names, connection information, pool state, or query telemetry.

Web and worker processes emit a `db_telemetry` aggregate at the configured interval. The payload contains query latency buckets, retry/error counts, and pool utilization/peak/saturation measurements without SQL text, credentials, hostnames, or connection strings. `db_pool_saturated` and `db_pool_recovered` are emitted once per pressure transition. The worker drains work, stops its reporter, disconnects Prisma, and closes its externally owned `pg` pool during graceful shutdown.

`WORKER_POLL_INTERVAL_MS` is bounded to 30 seconds so successfully committed outbox work remains eligible for the notification-visibility release target. Production manifests use one second.

## Local release gates

Run the PostgreSQL gates against a disposable, fully migrated localhost database whose name ends in `_migration_test`:

```bash
MIGRATION_TEST_DATABASE_URL=postgresql://postgres:password@127.0.0.1:5432/curve_migration_test npm run webhooks:integration:test
MIGRATION_TEST_DATABASE_URL=postgresql://postgres:password@127.0.0.1:5432/curve_migration_test npm run performance:gates
```

The webhook gate proves atomic receipt/outbox persistence, concurrent provider-event deduplication, payload conflicts, worker success/dead-letter state, replay, browser-role denial, and workspace isolation. The performance gate creates an isolated workspace with at least 10,000 issues and fails when board, transition, current-metric, one-year-chart, or cached-forecast p95 exceeds the documented budget.

Install the repository Playwright browser once, then run the combined E2E and accessibility gate:

```bash
npx playwright install chromium
npm run test:e2e
```

The accessibility scenarios run axe WCAG A/AA checks on the primary workspace surfaces and verify named keyboard/dialog behavior. CI also requires migration/RLS, authorization, webhook, worker, performance, dependency audit, CodeQL, secret, filesystem/container vulnerability, and CycloneDX SBOM gates.
