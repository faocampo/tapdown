# Coding-agent handoff

## Mission

Implement Curve according to this document set. Deliver in the phases in [Delivery and validation](09-delivery-and-validation.md); retain the product boundary in [Product specification](01-product-spec.md).

## Mandatory engineering rules

1. Use TypeScript with strict compiler settings, Next.js App Router, Tailwind, shadcn/ui, Supabase, and Prisma.
2. Keep route handlers, server actions, REST, MCP, webhook, worker, and AI adapters thin. Domain application services own commands and authorization.
3. Treat `workspace_id` as mandatory tenant isolation. Scope every read/write with membership authorization; enable and test RLS for browser-exposed data.
4. Enforce workflow transitions, parent cycle prevention, source-import idempotency, webhook idempotency, and API idempotency in tests before UI wiring.
5. Use server-generated identifier allocation, activity records, entity versions, input schemas, optimistic UI rollback, and accessible error messages.
6. Validate every integration request signature before persistence; queue slow work and make worker handlers idempotent.
7. AI and MCP mutation actions must produce a structured change proposal and require a positive confirmation field before invoking the normal mutation command.
8. Preserve the defined external contracts. Publish OpenAPI and MCP tool schemas from typed source or validate them in CI.
9. Keep all secrets out of source/client bundles/logs. Document every environment variable with owner, environment, and rotation procedure.
10. Do not build deferred modules unless a prerequisite requires a narrowly scoped implementation.

## Per-feature checklist

- Requirement IDs implemented and linked to tests.
- Authorization matrix and RLS policy added/updated.
- Zod input/output schema and meaningful error codes created.
- Domain/service tests, repository test, E2E scenario, and accessibility test added where applicable.
- Index/query plan reviewed for new list/filter/search route.
- Activity, audit, trace/log fields, retry/idempotency behavior defined.
- UI supports loading, empty, success, validation error, permission error, network failure, and keyboard navigation.
- API/MCP/docs updated and migration/backfill plan checked.

## Definition of done

A feature is done when its requirements pass in CI, its authorization/data invariants are tested, UX states are accessible, observability captures failure paths, database schema is migrated safely, and it is included in an end-to-end acceptance flow. Mark a feature blocked only with the precise missing credential, policy decision, or external-system access required.
