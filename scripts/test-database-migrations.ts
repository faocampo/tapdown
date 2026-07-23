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
    run(npm, ["run", "db:migrations:apply", "--", "--confirm-host=127.0.0.1", "--through=prisma:20260721000000_baseline"]);
    const retainedId = "11111111-1111-4111-8111-111111111111";
    await pool.query(
      "insert into public.workspaces (id, slug, name, timezone, updated_at) values ($1, 'upgrade-fixture', 'Upgrade fixture', 'UTC', now())",
      [retainedId],
    );
    run(npm, ["run", "db:migrations:apply", "--", "--confirm-host=127.0.0.1"]);
    run(npm, ["run", "db:migrations:apply", "--", "--confirm-host=127.0.0.1"]);
    run(npm, ["run", "db:migrations:audit"]);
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
