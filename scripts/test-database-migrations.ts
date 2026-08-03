import { spawnSync } from "node:child_process";
import { Pool } from "pg";
import { loadCanonicalMigrations } from "./migrations/manifest";

const url = process.env.MIGRATION_TEST_DATABASE_URL;
if (!url) throw new Error("MIGRATION_TEST_DATABASE_URL is required.");
const target = new URL(url);
if (!["127.0.0.1", "localhost"].includes(target.hostname) || !target.pathname.endsWith("_migration_test")) {
  throw new Error("Migration integration tests require a localhost database whose name ends with _migration_test.");
}

function run(command: string, args: string[]) {
  const result = spawnSync(command, args, {
    cwd: process.cwd(),
    env: { ...process.env, DATABASE_URL_MIGRATION: url, DATABASE_URL: url },
    encoding: "utf8",
  });
  if (result.status !== 0) throw new Error(`${result.stdout}\n${result.stderr}`.trim());
}

async function main() {
  const pool = new Pool({ connectionString: url, max: 1 });
  try {
    await pool.query("drop schema if exists public cascade");
    await pool.query("drop schema if exists auth cascade");
    await pool.query("create schema public");
    await pool.query("create schema auth");
    await pool.query(`
      do $$ begin create role anon; exception when duplicate_object then null; end $$;
      do $$ begin create role authenticated; exception when duplicate_object then null; end $$;
      do $$ begin create role service_role; exception when duplicate_object then null; end $$;
      create or replace function auth.uid() returns uuid language sql stable as $$ select null::uuid $$;
      create or replace function auth.jwt() returns jsonb language sql stable as $$ select '{}'::jsonb $$;
    `);
    const npm = process.platform === "win32" ? "npm.cmd" : "npm";
    run(npm, ["run", "db:migrations:apply", "--", "--confirm-host=127.0.0.1", "--through=supabase:20260722220000_customer_evidence"]);
    const retainedId = "11111111-1111-4111-8111-111111111111";
    const actorId = "22222222-2222-4222-8222-222222222222";
    const legacyCustomerId = "55555555-5555-4555-8555-555555555555";
    const legacyEvidenceId = "66666666-6666-4666-8666-666666666666";
    const legacyOpportunityId = "77777777-7777-4777-8777-777777777777";
    await pool.query(
      "insert into public.workspaces (id, slug, name, timezone, updated_at) values ($1, 'upgrade-fixture', 'Upgrade fixture', 'UTC', now())",
      [retainedId],
    );
    await pool.query(
      "insert into public.users (id, email, display_name, updated_at) values ($1, 'migration-test@curve.local', 'Migration Test', now())",
      [actorId],
    );
    await pool.query(
      "insert into public.customers (id, workspace_id, name, consent_class, created_by) values ($1, $2, 'Legacy customer', 'customer_approved', $3)",
      [legacyCustomerId, retainedId, actorId],
    );
    await pool.query(
      "insert into public.evidence (id, workspace_id, customer_id, kind, quote, sensitivity, review_status, created_by) values ($1, $2, $3, 'legacy_quote', 'Preserve this exact quote', 'customer_approved', 'accepted', $4)",
      [legacyEvidenceId, retainedId, legacyCustomerId, actorId],
    );
    await pool.query(
      "insert into public.opportunities (id, workspace_id, title, description, evidence_ids, status, created_by) values ($1, $2, 'Legacy theme', 'Preserve this populated theme', $3::jsonb, 'proposed', $4)",
      [legacyOpportunityId, retainedId, JSON.stringify([legacyEvidenceId]), actorId],
    );
    run(npm, ["run", "db:migrations:apply", "--", "--confirm-host=127.0.0.1"]);
    run(npm, ["run", "db:migrations:apply", "--", "--confirm-host=127.0.0.1"]);
    run(npm, ["run", "db:migrations:audit"]);

    const migratedCustomerEvidence = await pool.query<{
      retention_class: string;
      source_system: string;
      quote: string;
      theme_key: string;
      dataset_version: string;
      model_version: string;
    }>(`
      select
        c.retention_class,
        e.source_system,
        e.quote,
        o.theme_key,
        o.dataset_version,
        o.model_version
      from public.customers c
      join public.evidence e on e.customer_id = c.id
      join public.opportunities o on o.id = $3
      where c.id = $1 and e.id = $2
    `, [legacyCustomerId, legacyEvidenceId, legacyOpportunityId]);
    const migrated = migratedCustomerEvidence.rows[0];
    if (
      migrated?.retention_class !== "standard"
      || migrated.source_system !== "manual"
      || migrated.quote !== "Preserve this exact quote"
      || migrated.theme_key !== `legacy-${legacyOpportunityId}`
      || migrated.dataset_version !== `legacy-${legacyOpportunityId}`
      || migrated.model_version !== "legacy"
    ) {
      throw new Error("The populated customer-evidence fixture was not preserved and backfilled.");
    }

    await pool.query(
      "insert into public.memberships (workspace_id, user_id, role, status) values ($1, $2, 'manager', 'active')",
      [retainedId, actorId],
    );
    await pool.query("select set_config('request.jwt.claim.sub', $1, false)", [actorId]);
    const managerAccess = await pool.query<{ allowed: boolean }>(
      "select public.curve_can_manage_customer_evidence($1) as allowed",
      [retainedId],
    );
    await pool.query("update public.memberships set role = 'member' where workspace_id = $1 and user_id = $2", [retainedId, actorId]);
    const memberAccess = await pool.query<{ allowed: boolean }>(
      "select public.curve_can_manage_customer_evidence($1) as allowed",
      [retainedId],
    );
    const evidencePolicies = await pool.query<{ policy_count: string; forced_count: string }>(`
      select
        count(*)::text as policy_count,
        count(*) filter (where c.relforcerowsecurity)::text as forced_count
      from pg_policy p
      join pg_class c on c.oid = p.polrelid
      join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public'
        and c.relname in ('customers', 'customer_requests', 'evidence', 'opportunities', 'evidence_links')
        and p.polname like '%_manager_access'
    `);
    if (
      managerAccess.rows[0]?.allowed !== true
      || memberAccess.rows[0]?.allowed !== false
      || evidencePolicies.rows[0]?.policy_count !== "5"
      || evidencePolicies.rows[0]?.forced_count !== "5"
    ) {
      throw new Error("Customer-evidence manager authorization or forced RLS policies are incomplete.");
    }

    // Business state and its audit evidence must share one database transaction.
    await pool.query("begin");
    await pool.query("update public.workspaces set name = 'Must roll back', updated_at = now() where id = $1", [retainedId]);
    await pool.query(
      "insert into public.audit_events (workspace_id, actor_id, action, resource_type, resource_id, request_id) values ($1, $2, 'migration.rollback.test', 'workspace', $3, 'rollback-test')",
      [retainedId, actorId, retainedId],
    );
    await pool.query("rollback");
    const [rolledBackWorkspace, rolledBackAudit] = await Promise.all([
      pool.query<{ name: string }>("select name from public.workspaces where id = $1", [retainedId]),
      pool.query<{ count: string }>("select count(*)::text as count from public.audit_events where request_id = 'rollback-test'"),
    ]);
    if (rolledBackWorkspace.rows[0]?.name !== "Upgrade fixture" || rolledBackAudit.rows[0]?.count !== "0") {
      throw new Error("Business state and audit evidence did not roll back atomically.");
    }

    const auditId = "33333333-3333-4333-8333-333333333333";
    await pool.query(
      "insert into public.audit_events (id, workspace_id, actor_id, action, resource_type, resource_id, request_id) values ($1, $2, $3, 'migration.append-only.test', 'workspace', $4, 'append-only-test')",
      [auditId, retainedId, actorId, retainedId],
    );
    await pool.query(`
      do $$
      begin
        begin
          update public.audit_events set outcome = 'changed' where id = '${auditId}'::uuid;
          raise exception 'append-only trigger did not reject the update';
        exception when sqlstate '55000' then
          null;
        end;
      end $$
    `);
    const appendOnly = await pool.query<{ protected: boolean }>(
      "select outcome = 'succeeded' as protected from public.audit_events where id = $1",
      [auditId],
    );
    if (appendOnly.rows[0]?.protected !== true) throw new Error("Audit events are not append-only.");

    const rawKeyHash = "a".repeat(64);
    const payloadDigest = "b".repeat(64);
    const actionHex = Buffer.from("migration.idempotency.test").toString("hex");
    const resourceHex = Buffer.from(retainedId).toString("hex");
    const envelope = `ci1:${rawKeyHash}:${actorId}:${retainedId}:${actionHex}:${resourceHex}:${payloadDigest}:201`;
    await pool.query(
      "insert into public.idempotency_keys (id, workspace_id, actor_id, key_hash, payload_hash, response, expires_at) values ($1, $2, $3, $4, 'legacy', '{}'::jsonb, now() + interval '1 day')",
      ["44444444-4444-4444-8444-444444444444", retainedId, actorId, envelope],
    );
    const binding = await pool.query<{ key_hash: string; action: string; resource_id: string; scope_payload_hash: string; response_status: number }>(
      "select key_hash, action, resource_id, scope_payload_hash, response_status from public.idempotency_keys where key_hash = $1",
      [rawKeyHash],
    );
    if (
      binding.rows[0]?.action !== "migration.idempotency.test"
      || binding.rows[0]?.resource_id !== retainedId
      || binding.rows[0]?.scope_payload_hash !== payloadDigest
      || binding.rows[0]?.response_status !== 201
    ) throw new Error("The idempotency envelope was not normalized and scope-bound.");

    const quotaHash = "c".repeat(64);
    const firstQuota = await pool.query<{ allowed: boolean }>("select allowed from public.consume_request_quota('workspace', $1, 1, 60)", [quotaHash]);
    const secondQuota = await pool.query<{ allowed: boolean; retry_after_seconds: number }>("select allowed, retry_after_seconds from public.consume_request_quota('workspace', $1, 1, 60)", [quotaHash]);
    if (firstQuota.rows[0]?.allowed !== true || secondQuota.rows[0]?.allowed !== false || (secondQuota.rows[0]?.retry_after_seconds ?? 0) < 1) {
      throw new Error("Durable quota enforcement did not reject the over-limit request.");
    }

    await pool.query("drop table public.curve_schema_migrations");
    const lastMigrationId = loadCanonicalMigrations().at(-1)?.id;
    if (!lastMigrationId) throw new Error("The canonical migration manifest is empty.");
    run(npm, [
      "run",
      "db:migrations:baseline",
      "--",
      `--through=${lastMigrationId}`,
      "--confirm-baseline",
      "--confirm-host=127.0.0.1",
    ]);
    run(npm, ["run", "db:migrations:audit"]);
    const [retained, ledger] = await Promise.all([
      pool.query<{ count: string }>("select count(*)::text as count from public.workspaces where id = $1", [retainedId]),
      pool.query<{ count: string }>("select count(*)::text as count from public.curve_schema_migrations"),
    ]);
    if (retained.rows[0]?.count !== "1") throw new Error("The populated upgrade fixture was not retained.");
    if (Number(ledger.rows[0]?.count) < 1) throw new Error("The canonical migration ledger is empty.");
    console.log(`Migration integration test passed with ${ledger.rows[0]?.count} ledger entries and retained fixture data.`);
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : "Migration integration test failed.");
  process.exitCode = 1;
});
