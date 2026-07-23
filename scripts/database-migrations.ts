import { parseArgs } from "node:util";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { Pool, type PoolClient } from "pg";
import { criticalDrift, loadCanonicalMigrations, relativeMigrationPath, verifyCanonicalManifest } from "./migrations/manifest";

const LEDGER = "public.curve_schema_migrations";
const LOCK_KEY = 4_287_836_641;

function migrationUrl() {
  const value = process.env.DATABASE_URL_MIGRATION ?? process.env.DIRECT_URL;
  if (!value) throw new Error("DATABASE_URL_MIGRATION or DIRECT_URL is required for database migration commands.");
  return value;
}

function safeHost(value: string) {
  return new URL(value).hostname;
}

async function ensureLedger(client: PoolClient) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS ${LEDGER} (
      id text PRIMARY KEY,
      source text NOT NULL,
      version text NOT NULL,
      checksum text NOT NULL,
      baselined boolean NOT NULL DEFAULT false,
      execution_ms integer NOT NULL DEFAULT 0,
      applied_at timestamptz NOT NULL DEFAULT now()
    )
  `);
}

async function appliedMigrations(client: PoolClient) {
  const exists = await client.query<{ ledger: string | null }>("select to_regclass($1) as ledger", [LEDGER]);
  if (!exists.rows[0]?.ledger) return new Map<string, { checksum: string; baselined: boolean }>();
  const result = await client.query<{ id: string; checksum: string; baselined: boolean }>(
    `select id, checksum, baselined from ${LEDGER} order by applied_at, id`,
  );
  return new Map(result.rows.map((row) => [row.id, row]));
}

async function withClient<T>(callback: (client: PoolClient) => Promise<T>) {
  const pool = new Pool({ connectionString: migrationUrl(), max: 1 });
  const client = await pool.connect();
  try {
    return await callback(client);
  } finally {
    client.release();
    await pool.end();
  }
}

async function plan(root: string) {
  const entries = loadCanonicalMigrations(root);
  const errors = verifyCanonicalManifest(entries);
  if (errors.length) throw new Error(errors.join("\n"));
  const applied = await withClient((client) => appliedMigrations(client));
  for (const entry of entries) {
    const record = applied.get(entry.id);
    const state = !record ? "pending" : record.checksum === entry.checksum ? (record.baselined ? "baselined" : "applied") : "checksum-mismatch";
    console.log(`${state.padEnd(18)} ${entry.id}  ${relativeMigrationPath(root, entry.path)}`);
  }
  if ([...applied].some(([id]) => !entries.some((entry) => entry.id === id))) {
    throw new Error("The database ledger contains migration IDs that are absent from the repository manifest.");
  }
}

async function apply(root: string, confirmedHost: string | undefined, through?: string) {
  const url = migrationUrl();
  const host = safeHost(url);
  if (!confirmedHost || confirmedHost !== host) {
    throw new Error(`Refusing migration apply. Re-run with --confirm-host=${host} after backup and staging rehearsal.`);
  }
  const allEntries = loadCanonicalMigrations(root);
  const errors = verifyCanonicalManifest(allEntries);
  if (errors.length) throw new Error(errors.join("\n"));
  const target = through ? allEntries.findIndex((entry) => entry.id === through) : allEntries.length - 1;
  if (target < 0) throw new Error(`Unknown canonical migration id: ${through}`);
  const entries = allEntries.slice(0, target + 1);
  await withClient(async (client) => {
    await client.query("select pg_advisory_lock($1)", [LOCK_KEY]);
    try {
      await ensureLedger(client);
      const applied = await appliedMigrations(client);
      const unknown = [...applied.keys()].filter((id) => !allEntries.some((entry) => entry.id === id));
      if (unknown.length) throw new Error(`Database ledger contains unknown migration IDs: ${unknown.join(", ")}`);
      for (const entry of entries) {
        const prior = applied.get(entry.id);
        if (prior?.checksum === entry.checksum) continue;
        if (prior) throw new Error(`Checksum mismatch for applied migration ${entry.id}. Use a forward fix; never edit applied SQL.`);
        const startedAt = Date.now();
        await client.query("begin");
        try {
          await client.query(entry.sql);
          await client.query(
            `insert into ${LEDGER} (id, source, version, checksum, execution_ms) values ($1, $2, $3, $4, $5)`,
            [entry.id, entry.source, entry.version, entry.checksum, Date.now() - startedAt],
          );
          await client.query("commit");
          console.log(`applied ${entry.id}`);
        } catch (error) {
          await client.query("rollback");
          throw error;
        }
      }
    } finally {
      await client.query("select pg_advisory_unlock($1)", [LOCK_KEY]);
    }
  });
}

async function baseline(root: string, through: string | undefined, confirmedHost: string | undefined, confirmed: boolean) {
  const url = migrationUrl();
  const host = safeHost(url);
  if (!confirmed || !through || confirmedHost !== host) {
    throw new Error(`Refusing ledger baseline. Supply --through=<migration-id> --confirm-baseline --confirm-host=${host} after schema audit.`);
  }
  const entries = loadCanonicalMigrations(root);
  const errors = verifyCanonicalManifest(entries);
  if (errors.length) throw new Error(errors.join("\n"));
  const target = entries.findIndex((entry) => entry.id === through);
  if (target < 0) throw new Error(`Unknown canonical migration id: ${through}`);
  await withClient(async (client) => {
    await client.query("begin");
    try {
      await client.query("select pg_advisory_xact_lock($1)", [LOCK_KEY]);
      await ensureLedger(client);
      const core = await client.query<{ present: boolean }>(
        "select to_regclass('public.workspaces') is not null and to_regclass('public.issues') is not null as present",
      );
      if (!core.rows[0]?.present) throw new Error("Core Curve tables are absent; use a clean apply instead of baselining.");
      for (const entry of entries.slice(0, target + 1)) {
        const recorded = await client.query(
          `insert into ${LEDGER} (id, source, version, checksum, baselined) values ($1, $2, $3, $4, true)
           on conflict (id) do update set checksum = excluded.checksum
           where ${LEDGER}.checksum = excluded.checksum`,
          [entry.id, entry.source, entry.version, entry.checksum],
        );
        if (recorded.rowCount !== 1) throw new Error(`Checksum conflict while baselining ${entry.id}.`);
      }
      await client.query("commit");
    } catch (error) {
      await client.query("rollback");
      throw error;
    }
  });
}

async function audit(root: string) {
  const entries = loadCanonicalMigrations(root);
  const manifestErrors = verifyCanonicalManifest(entries);
  if (manifestErrors.length) throw new Error(manifestErrors.join("\n"));
  await withClient(async (client) => {
    const applied = await appliedMigrations(client);
    const unknown = [...applied.keys()].filter((id) => !entries.some((entry) => entry.id === id));
    if (unknown.length) throw new Error(`Database ledger contains unknown migration IDs: ${unknown.join(", ")}`);
    const pending = entries.filter((entry) => applied.get(entry.id)?.checksum !== entry.checksum);
    if (pending.length) throw new Error(`Database has ${pending.length} pending or checksum-mismatched canonical migrations.`);
    const rls = await client.query<{ table_name: string }>(`
      select c.relname as table_name
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public'
        and c.relkind = 'r'
        and c.relname <> 'curve_schema_migrations'
        and (not c.relrowsecurity or not c.relforcerowsecurity)
      order by c.relname
    `);
    if (rls.rows.length) throw new Error(`RLS is not enabled and forced on: ${rls.rows.map((row) => row.table_name).join(", ")}`);
  });
  const prisma = spawnSync(
    resolve(root, "node_modules/.bin/prisma"),
    ["migrate", "diff", "--from-config-datasource", "--to-schema=prisma/schema.prisma", "--exit-code"],
    {
      cwd: root,
      env: { ...process.env, DATABASE_URL: migrationUrl() },
      encoding: "utf8",
    },
  );
  if (prisma.status === 1) throw new Error(prisma.stderr.trim() || "Prisma drift audit failed.");
  const diff = `${prisma.stdout}\n${prisma.stderr}`;
  const critical = criticalDrift(diff);
  if (critical.length) throw new Error(`Contract-critical Prisma drift:\n${critical.join("\n")}`);
  const warningCount = diff.split(/\r?\n/).filter((line) => /^\s+\[(?:\+|-|\*)\]/.test(line)).length;
  console.log(`Database migration audit passed with ${warningCount} representational/operational drift notices.`);
}

async function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      "confirm-host": { type: "string" },
      "confirm-baseline": { type: "boolean", default: false },
      through: { type: "string" },
    },
  });
  const command = positionals[0] ?? "verify";
  const root = process.cwd();
  if (command === "verify") {
    const entries = loadCanonicalMigrations(root);
    const errors = verifyCanonicalManifest(entries);
    if (errors.length) throw new Error(errors.join("\n"));
    console.log(`Canonical migration manifest verified: ${entries.length} ordered entries.`);
  } else if (command === "plan") {
    await plan(root);
  } else if (command === "apply") {
    await apply(root, values["confirm-host"], values.through);
  } else if (command === "baseline") {
    await baseline(root, values.through, values["confirm-host"], values["confirm-baseline"]);
  } else if (command === "audit") {
    await audit(root);
  } else {
    throw new Error(`Unknown migration command: ${command}`);
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : "Database migration command failed.");
  process.exitCode = 1;
});
