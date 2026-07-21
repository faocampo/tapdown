# Technical architecture

## Chosen architecture

```mermaid
flowchart LR
  B[Browser] --> ALB[AWS ALB]
  ALB --> WEB[Next.js on EKS]
  WEB --> APP[Application services]
  APP --> PRISMA[Prisma]
  PRISMA --> PG[(Supabase Postgres)]
  WEB --> AUTH[Supabase Auth]
  APP --> ST[Supabase Storage]
  APP --> RT[Supabase Realtime]
  GL[GitLab webhooks/API] --> WH[Webhook endpoint]
  SL[Slack Events/Actions/API] --> WH
  WH --> Q[Postgres transactional outbox]
  Q --> WK[Worker on EKS]
  WK --> PG
  MCP[MCP client] --> MCPAPI[MCP HTTP endpoint]
  MCPAPI --> APP
```

## Runtime boundaries

- **Next.js App Router** renders authenticated pages and hosts typed route handlers/server actions. Components never access privileged credentials.
- **Application services** own authorization, validation, domain events, transaction boundaries, progress calculation requests, audit records, and outbox enqueueing. Shared services are used by UI, REST, MCP, webhooks, and AI.
- **Prisma** supplies typed database access and schema migrations. Use direct SQL migrations for RLS, FTS, triggers, extensions, and performance-sensitive queries, checked into source control beside Prisma migrations.
- **Supabase** provides Postgres, Google OAuth-backed Auth, private Storage buckets, and opt-in Realtime channels. Enable RLS on exposed schema tables. [Supabase RLS](https://supabase.com/docs/guides/database/postgres/row-level-security)
- **Worker** leases Postgres outbox rows with `FOR UPDATE SKIP LOCKED` for webhook processing, Kanban daily metrics, alerts, Slack reminders, search indexing, progress recalculation, reconciliation, and AI requests.

## Proposed source layout

```text
src/
  app/(app)/w/[workspace]/...      # route composition only
  app/api/v1/...                   # REST adapters
  app/api/webhooks/...             # signature verification + queue only
  app/api/mcp/...                  # MCP transport adapter
  modules/<domain>/
    application/ domain/ infrastructure/ ui/
  lib/auth/ lib/db/ lib/validation/ lib/observability/
prisma/                             # schema and conventional migrations
supabase/migrations/                # RLS, functions, FTS and SQL migrations
workers/                             # job processors
```

## Deployment and configuration

- EKS has separate web and worker deployments, Horizontal Pod Autoscalers, readiness/liveness probes, minimum two replicas in production, and rolling releases.
- AWS Secrets Manager injects GitLab/Slack OAuth credentials, signing secrets, encryption keys, AI credentials, and Supabase service-role keys at runtime. Public publishable Supabase key remains client configuration only.
- Use a private Supabase Storage bucket for attachments; issue an authorization-checked signed upload URL and persist metadata after server validation.
- Provision staging and production as separate AWS/Supabase projects with separate OAuth/webhook credentials. Promote an immutable image after migrations run.

## Reliability patterns

- Verify and persist inbound webhook event ID before enqueueing; unique provider event ID makes redelivery safe.
- Use transactional outbox rows for integration notifications and asynchronous recalculations; worker retries use exponential backoff and a dead-letter state with admin visibility.
- Kanban transitions calculate entry capacity directly inside a serializable transaction after acquiring sorted advisory locks. Board reads consume a materialized capacity shape; worker projections remain reconstructable from the immutable ledger.
- All mutation APIs accept an idempotency key; return prior response for a matching caller/key/payload hash.
- Use structured logs with `request_id`, `workspace_id`, `actor_id`, entity ID, integration event ID; emit traces across web, worker, and external calls.
