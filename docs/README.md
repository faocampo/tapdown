# Curve product blueprint

This directory is the implementation contract for **Curve**, an internal, desktop-first project-management platform for the Web, Backend, Android, iOS, Data Engineering, and AI Engineering teams.

## Product boundary

Curve manages product-delivery and support-request work. It supports issues, projects, initiatives, roadmap planning, board/list/roadmap views, comments, search, basic dashboards, Google sign-in, GitLab, Slack, Google Workspace, Figma, a public API, MCP, AI assistance, and manual ClickUp migration.

The initial workspace has roughly 24 members across six teams. Every feature must keep its domain boundary clear so dashboards, integrations, automation, views, and AI can grow independently.

## Reading and implementation order

1. [Product specification](01-product-spec.md) — outcome, roles, scope, workflow rules, acceptance criteria.
2. [Functional requirements](02-functional-requirements.md) — testable behaviour by module.
3. [Experience specification](03-ux-specification.md) — routes, interaction model, visual and accessibility requirements.
4. [Data model](04-data-model.md) — entities, relationships, invariants, indexes, and migration mapping.
5. [Architecture](05-technical-architecture.md) — Next.js/Supabase/Prisma/EKS design and operations.
6. [API, MCP, and AI](06-api-mcp-ai.md) — contracts, tools, agent constraints, and AI use cases.
7. [Integrations and migration](07-integrations-and-migration.md) — GitLab, Slack, Figma, Google Workspace, ClickUp.
8. [Security and non-functional requirements](08-security-and-nfr.md) — authorization, performance SLOs, observability, reliability.
9. [Delivery and validation plan](09-delivery-and-validation.md) — phases, test plan, release gates.
10. [Coding-agent handoff](10-coding-agent-handoff.md) — execution instructions and definition of done.
11. [Kanban flow implementation](12-kanban-flow.md) — Definition of Workflow, WIP enforcement, flow metrics, replenishment, analytics, reviews, experiments, and forecasting.

## Decisions locked for v1

| Decision | Selected approach |
| --- | --- |
| Platform | Desktop-first English web app |
| Frontend | Next.js App Router, TypeScript, Tailwind CSS, shadcn/ui |
| Data/auth | Supabase Postgres, Auth, Storage, Realtime |
| Data access | Prisma ORM; server-side application services own writes |
| Hosting | Containerized Next.js service on AWS EKS; managed Supabase project |
| Login | Google OAuth through Supabase Auth |
| Visibility | Internal workspace only; no external collaborators |
| Flow management | Team-owned Kanban policies, item-count WIP controls, elapsed-time SLEs, and flow metrics |
| Scheduling | Persisted Kanban cadences and Slack reminders; no Calendar automation |
| Migration | Admin-guided manual ClickUp import, preserving source IDs |

## Open implementation choices

- Select OpenAPI 3.1 plus REST as the API transport; use versioned `/api/v1` routes.
- Select the official MCP TypeScript SDK with remote Streamable HTTP transport.
- Select Postgres full-text search in v1 and retain a `SearchProvider` port for a future dedicated engine.
- Select a purpose-built worker deployment on EKS with a Postgres transactional outbox, leased `SKIP LOCKED` polling, idempotent projections, exponential retry, and dead-letter handling.

## Supabase bootstrap

After the Prisma migrations are applied, run `npm run bootstrap:supabase` to create the Curve workspace, six teams, an observing Kanban policy, sample work, and an administrator. The command generates an administrator password when `BOOTSTRAP_ADMIN_PASSWORD` is absent; retain the output securely. Set `BOOTSTRAP_ADMIN_EMAIL` and `BOOTSTRAP_ADMIN_PASSWORD` before a rerun when the credential must remain unchanged.

## Source documents

Technical integration and security assertions are grounded in the primary documentation listed in [References](11-references.md).
