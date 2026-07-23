# Curve database migrations

Curve uses one canonical execution stream:

1. The three Prisma foundation migrations create the original application schema, workspace authorization helpers/policies, and authenticated read grants: `20260721000000_baseline`, `20260721120000_workspace_rls_policies`, and `20260721123000_grant_authenticated_read`.
2. Every file in `supabase/migrations/` runs once in numeric filename order. These files own subsequent schema changes, PostgreSQL functions, RLS, grants, backfills, and operational indexes.
3. Later files under `prisma/migrations/` are schema-history mirrors for review and Prisma diff tooling. The release runner does not execute them because several deliberately overlap the Supabase files.

`prisma/schema.prisma` remains the application schema contract. A schema change updates the Prisma schema and adds a forward Supabase migration. A Prisma mirror may be checked in for review, but it is outside the canonical execution stream.

## Verification and planning

Run the repository-only invariant check:

```bash
npm run db:migrations:verify
```

For a target database, set the owner-only `DATABASE_URL_MIGRATION` or `DIRECT_URL`, then inspect the ledger without mutation:

```bash
npm run db:migrations:plan
```

The runner records SHA-256 checksums in `public.curve_schema_migrations`. A changed applied file, unknown database migration, duplicate ID, or ordering error fails closed. Logs contain migration IDs and paths, never connection strings.

After apply, run the database audit:

```bash
npm run db:migrations:audit
```

The audit requires every canonical checksum, verifies `ENABLE` and `FORCE ROW LEVEL SECURITY` on every Curve table, and runs Prisma's read-only schema diff. Missing tables/enums/columns or relationship drift fail the command. PostgreSQL-only indexes, timestamp representation, database defaults, physical index names, and the migration ledger remain reported as non-blocking operational differences.

## Clean database

1. Create a separate Supabase project or production-compatible staging clone.
2. Confirm Auth schemas and the `anon`, `authenticated`, and `service_role` roles exist.
3. Back up the target and record the hostname.
4. Apply with an exact hostname confirmation:

```bash
npm run db:migrations:apply -- --confirm-host=db.example.supabase.co
```

Each migration and its ledger row commit atomically under a database-wide advisory lock. A failed migration rolls back and remains pending.

## Existing database baseline

Never infer an existing database's history from table presence alone.

1. Take a restorable backup.
2. Restore it into staging.
3. Run `npm run db:migrations:plan`.
4. Compare the database to `prisma/schema.prisma` with Prisma's read-only migrate diff.
5. Review every migration through the last known applied file.
6. Record only the reviewed prefix:

```bash
npm run db:migrations:baseline -- \
  --through=supabase:20260722240000_kanban_metric_observation_timestamp \
  --confirm-baseline \
  --confirm-host=db.staging.example.co
```

7. Run the plan again, apply the remaining forward files in staging, verify row counts and application behavior, and repeat the approved procedure in production.

Baselining records checksums without executing SQL. It requires existing core Curve tables and explicit target, prefix, and hostname confirmations. A checksum conflict aborts. For a partially applied file, write a new idempotent forward repair migration before recording that file.

## Verification after apply

- `npm run db:migrations:plan` reports every entry as `applied` or reviewed `baselined`.
- `npm run db:migrations:audit` reports no contract-critical Prisma drift and lists any approved PostgreSQL representation or operational-index differences.
- Two-workspace RLS tests pass with web and worker roles.
- Demand, transition, flow-run, audit, and outbox row counts reconcile before and after.
- Bootstrap and authenticated create, comment, transition, metric, webhook, and worker flows pass.

## Rollback and recovery

Schema history is append-only. Deploy the prior application image when compatible and repair database changes with a new forward migration. Restore the rehearsed backup only for a destructive or incompatible failure. Never edit a migration whose checksum is present in the ledger.
