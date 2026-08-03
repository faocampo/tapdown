import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const migrationDirectory = join(process.cwd(), "supabase", "migrations");

describe("Supabase migration ordering", () => {
  it("defines the JWT workspace RLS helper before policies reference it", () => {
    const files = readdirSync(migrationDirectory).filter((file) => file.endsWith(".sql")).sort();
    const helperIndex = files.indexOf("20260721000000_rls_context_helpers.sql");
    expect(helperIndex).toBeGreaterThanOrEqual(0);
    for (const file of files) {
      const sql = readFileSync(join(migrationDirectory, file), "utf8");
      if (sql.includes("current_workspace_id()")) expect(helperIndex).toBeLessThanOrEqual(files.indexOf(file));
    }
  });

  it("fails closed for a missing or malformed workspace claim", () => {
    const sql = readFileSync(join(migrationDirectory, "20260721000000_rls_context_helpers.sql"), "utf8");
    expect(sql).toContain("ELSE NULL");
    expect(sql).toContain("app_metadata");
    expect(sql).toContain("REVOKE ALL ON FUNCTION public.current_workspace_id() FROM PUBLIC, anon");
  });

  it("defines the trusted runtime claim bridge after the base helpers", () => {
    const files = readdirSync(migrationDirectory).filter((file) => file.endsWith(".sql")).sort();
    const runtimeFile = "20260725100000_runtime_rls_context.sql";
    expect(files.indexOf(runtimeFile)).toBeGreaterThan(files.indexOf("20260721000000_rls_context_helpers.sql"));
    const sql = readFileSync(join(migrationDirectory, runtimeFile), "utf8");
    expect(sql).toContain("current_actor_id");
    expect(sql).toContain("request.workspace_id");
    expect(sql).toContain("request.jwt.claim.sub");
    expect(sql).toContain("curve_web");
    expect(sql).toContain("curve_worker");
    expect(sql).toContain("for all to %I");
    expect(sql).toContain("current_workspace_id()");
  });

  it("uses entity-specific visibility policies for sensitive workspace records", () => {
    const sql = readFileSync(join(migrationDirectory, "20260723150000_entity_scoped_rls.sql"), "utf8");
    expect(sql).toContain("curve_has_team_access");
    expect(sql).toContain("curve_saved_views_read");
    expect(sql).toContain("owner_id = auth.uid()");
    expect(sql).toContain("curve_kanban_notifications_read");
    expect(sql).toContain("recipient_id = auth.uid()");
    expect(sql).toContain("curve_forecast_cache_read");
    expect(sql).toContain("curve_review_sessions_read");
    expect(sql).toContain("curve_report_snapshots_read");
  });

  it("forces RLS for runtime roles on every Curve table", () => {
    const sql = readFileSync(join(migrationDirectory, "20260724000000_force_rls_runtime.sql"), "utf8");
    expect(sql).toContain("FORCE ROW LEVEL SECURITY");
    expect(sql).toContain("kanban_notifications");
    expect(sql).toContain("notification_preferences");
    expect(sql).toContain("agent_runs");
    expect(sql).toContain("report_deliveries");
  });

  it("protects persisted forecast jobs with team-scoped RLS", () => {
    const sql = readFileSync(join(migrationDirectory, "20260724100000_forecast_jobs.sql"), "utf8");
    expect(sql).toContain("CREATE TABLE IF NOT EXISTS public.forecast_jobs");
    expect(sql).toContain("curve_forecast_jobs_read");
    expect(sql).toContain("curve_forecast_jobs_write");
    expect(sql).toContain("curve_has_team_access(team_id)");
    expect(sql).toContain("FORCE ROW LEVEL SECURITY");
  });

  it("protects compensation commands by creator identity", () => {
    const sql = readFileSync(join(migrationDirectory, "20260724110000_action_undos.sql"), "utf8");
    expect(sql).toContain("CREATE TABLE IF NOT EXISTS public.action_undos");
    expect(sql).toContain("curve_action_undos_read");
    expect(sql).toContain("actor_id = auth.uid()");
    expect(sql).toContain("curve_action_undos_update");
    expect(sql).toContain("FORCE ROW LEVEL SECURITY");
  });

  it("indexes idempotency expiry for bounded replay retention", () => {
    const files = readdirSync(migrationDirectory).filter((file) => file.endsWith(".sql")).sort();
    const retentionFile = "20260725110000_idempotency_retention.sql";
    expect(files.indexOf(retentionFile)).toBeGreaterThan(files.indexOf("20260725100000_runtime_rls_context.sql"));
    const sql = readFileSync(join(migrationDirectory, retentionFile), "utf8");
    expect(sql).toContain("idempotency_keys_workspace_expiry_idx");
    expect(sql).toContain("expires_at");
  });

  it("enforces one demand item per provider source without deleting migrated demand", () => {
    const migration = readFileSync(join(migrationDirectory, "20260727200000_demand_source_uniqueness.sql"), "utf8");
    expect(migration).toContain("row_number() OVER");
    expect(migration).toContain("detachedDuplicateSourceId");
    expect(migration).toContain("source_id = NULL");
    expect(migration).toContain("CREATE UNIQUE INDEX demand_items_source_id_key");
    expect(migration.toLowerCase()).not.toContain("delete from");
  });

  it("uses valid partial indexes for nullable Kanban metric dimensions", () => {
    const migration = readFileSync(join(migrationDirectory, "202607210002_kanban_security_and_operations.sql"), "utf8");
    expect(migration).toContain("kanban_metric_daily_unique_workflow");
    expect(migration).toContain("kanban_metric_daily_unique_state_class");
    expect(migration).not.toContain("class_of_service::text");
  });

  it("reconciles notification and saved-view schema contracts without dropping data", () => {
    const notification = readFileSync(join(migrationDirectory, "20260723100000_notification_preferences.sql"), "utf8");
    const reconciliation = readFileSync(join(migrationDirectory, "20260727300000_schema_contract_reconciliation.sql"), "utf8");
    expect(notification).toContain("CREATE TABLE IF NOT EXISTS public.notification_preferences");
    expect(notification).toContain("FORCE ROW LEVEL SECURITY");
    expect(reconciliation).toContain("USING visibility::text::public.\"SavedViewVisibility\"");
    expect(reconciliation).toContain("issue_blocks_issue_id_fkey");
    expect(reconciliation.toLowerCase()).not.toContain("drop table");
  });

  it("binds idempotency replays, audit evidence, quotas, and bounded jobs at the database boundary", () => {
    const migration = readFileSync(join(migrationDirectory, "20260727400000_idempotency_scope_binding.sql"), "utf8");
    expect(migration).toContain('CREATE TYPE public."IdempotencyState"');
    expect(migration).toContain("idempotency_keys_key_hash_key");
    expect(migration).toContain("row_number() OVER");
    expect(migration).toContain("legacy-collision");
    expect(migration).toContain("curve_normalize_idempotency_envelope");
    expect(migration).toContain("scope_payload_hash");
    expect(migration).toContain("CREATE TABLE IF NOT EXISTS public.audit_events");
    expect(migration).toContain("curve_reject_audit_mutation");
    expect(migration).toContain("CREATE TABLE IF NOT EXISTS public.request_quota_buckets");
    expect(migration).toContain("consume_request_quota");
    expect(migration).toContain("CREATE TABLE IF NOT EXISTS public.import_jobs");
    expect(migration).toContain("operation_budget");
    expect(migration).toContain("cancel_requested_at");
    expect(migration).toContain("FORCE ROW LEVEL SECURITY");
    expect(migration.toLowerCase()).not.toContain("drop table");
  });
});
