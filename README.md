# Curve

Curve is an internal product-delivery workspace for Web, Backend, Android, iOS, Data Engineering, and AI Engineering teams. It connects initiatives, projects, issues, team workflows, delivery signals, and contextual collaboration in one desktop-first application.

## Included product surface

- Personal work and workspace dashboards with throughput, priorities, blockers, overdue work, and project health.
- Issue list and board views, team grouping, instant filtering, keyboard creation (`c`), workspace search (`/`), issue detail, comments, GitLab activity, and workflow updates.
- Initiative directory and quarter roadmap with project lanes, progress, owners, dates, and health.
- Workspace settings for members, teams, workflows, labels, integrations, ClickUp import, API/MCP, and AI configuration.
- Strict domain rules for workflow transitions, progress calculation, hierarchy cycles, authorization boundaries, issue-key extraction, and import identity.
- Prisma tenant model, Supabase RLS/search foundations, versioned REST conventions, OpenAPI 3.1 contract, signed GitLab/Slack webhook adapters, idempotent worker boundary, and EKS deployment manifests.
- Persistent Kanban Definitions of Workflow with immutable policy versions, observation-to-enforcement rollout, overlapping state/group/workflow/class WIP controls, audited overrides, replenishment, SLE aging, flow analytics, blockers, dependencies, reviews, experiments, and probabilistic forecasts.

The complete implementation contract lives in [docs/README.md](docs/README.md).

## Stack

- Next.js App Router, React, strict TypeScript
- Tailwind CSS and shadcn/ui-compatible local primitives
- Supabase Auth, Postgres, Storage, Realtime, and RLS
- Prisma ORM and checked-in SQL migrations
- REST `/api/v1`, remote MCP boundary, asynchronous workers
- Containerized web and worker services on AWS EKS

## Run locally

Requirements: Node.js 22+ and npm.

```bash
npm install
cp .env.example .env.local
npm run prisma:generate
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). The product shell runs with representative demo data when `KANBAN_PERSISTENCE_MODE=demo`. Configure Supabase, set `KANBAN_PERSISTENCE_MODE=postgres`, and provide the server-only values from `.env.example` for authenticated persistent operation.

## Service lifecycle

For convenience, the shell scripts in `bin/` manage the full local service:

```bash
bin/install.sh  # install dependencies, create .env.local, generate Prisma
bin/start.sh    # start web and worker in the background
bin/stop.sh     # stop web and worker
```

Logs and PID files are written to `/tmp/curve-web.*` and `/tmp/curve-worker.*`. Set `CURVE_PID_DIR` to change the directory.

## Test

`bin/test.sh` runs each test suite independently, or all of them in sequence:

```bash
bin/test.sh unit         # fast, fully-mocked vitest suite
bin/test.sh integration  # migrations, worker outbox, webhooks, performance gates (needs Postgres)
bin/test.sh e2e          # Playwright end-to-end and accessibility gate
bin/test.sh all          # unit, then integration, then e2e
```

`integration` requires `MIGRATION_TEST_DATABASE_URL` pointing at a disposable, fully migrated localhost database whose name ends in `_migration_test` (see [environment and operations](docs/ENVIRONMENT.md#local-release-gates)):

```bash
MIGRATION_TEST_DATABASE_URL=postgresql://postgres:password@127.0.0.1:5432/curve_migration_test bin/test.sh integration
```

## Validate

```bash
npm run typecheck
npm run lint
bin/test.sh unit
npm run build
```

Database schema validation additionally requires a syntactically valid PostgreSQL `DATABASE_URL`:

```bash
DATABASE_URL=postgresql://curve:curve@localhost:5432/curve npm run prisma:validate
```

## Architecture

Routes compose the application in `src/app`. Domain modules own rules, schemas, and service boundaries under `src/modules`. Prisma and Supabase migrations define persistence and tenant isolation. Webhooks acknowledge quickly after signature validation; workers own slow, retryable processing. Every production query and mutation is scoped to an authenticated workspace membership.

Kanban reads and writes use `kanbanRuntime`: production selects the Prisma/Postgres repository; explicit demo mode selects the process-local review fixture. All transition transports call the same transactional policy decision. The generated OpenAPI 3.1 document is available at `/api/openapi`.

See [environment and operations](docs/ENVIRONMENT.md) for secret ownership, rollout, and rollback.

## Security baseline

Curve validates inputs at browser/API/MCP/webhook boundaries, preserves stable error codes and request IDs, uses server-only privileged credentials, verifies integration signatures before parsing or persistence, and records privileged changes through immutable activity/audit paths. RLS is a second tenant boundary alongside application-service authorization.

## License

See [LICENSE](LICENSE).
