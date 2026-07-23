import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { basename, join, resolve } from "node:path";

export type CanonicalMigration = {
  id: string;
  source: "prisma-foundation" | "supabase";
  version: string;
  path: string;
  checksum: string;
  sql: string;
};

const VERSION = /^(\d{12,14})(?:_|$)/;

function sha256(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

function migrationVersion(file: string) {
  const match = basename(file).match(VERSION);
  if (!match) throw new Error(`Migration file has no sortable numeric version: ${file}`);
  return match[1];
}

export function loadCanonicalMigrations(root = process.cwd()): CanonicalMigration[] {
  const prismaFoundations = [
    "20260721000000_baseline",
    "20260721120000_workspace_rls_policies",
    "20260721123000_grant_authenticated_read",
  ];
  const supabaseDirectory = resolve(root, "supabase/migrations");
  const files = readdirSync(supabaseDirectory)
    .filter((file) => file.endsWith(".sql"))
    .sort((left, right) => migrationVersion(left).localeCompare(migrationVersion(right)) || left.localeCompare(right));
  const entries: CanonicalMigration[] = prismaFoundations.map((name) => {
    const path = resolve(root, `prisma/migrations/${name}/migration.sql`);
    const sql = readFileSync(path, "utf8");
    return {
      id: `prisma:${name}`,
      source: "prisma-foundation",
      version: migrationVersion(name),
      path,
      checksum: sha256(sql),
      sql,
    };
  });
  for (const file of files) {
    const path = join(supabaseDirectory, file);
    const sql = readFileSync(path, "utf8");
    entries.push({
      id: `supabase:${file.replace(/\.sql$/, "")}`,
      source: "supabase",
      version: migrationVersion(file),
      path,
      checksum: sha256(sql),
      sql,
    });
  }
  return entries;
}

export function verifyCanonicalManifest(entries: CanonicalMigration[]) {
  const errors: string[] = [];
  const ids = new Set<string>();
  let previous = "";
  let previousSource = "";
  for (const entry of entries) {
    if (ids.has(entry.id)) errors.push(`Duplicate migration id: ${entry.id}`);
    ids.add(entry.id);
    if (!entry.sql.trim()) errors.push(`Empty migration: ${entry.id}`);
    if (entry.source === previousSource && previous && entry.version < previous) errors.push(`Out-of-order migration: ${entry.id}`);
    if (entry.source !== previousSource) previous = "";
    previous = entry.version;
    previousSource = entry.source;
  }
  if (entries[0]?.id !== "prisma:20260721000000_baseline") {
    errors.push("The canonical stream must begin with the immutable Prisma baseline.");
  }
  const firstSupabase = entries.findIndex((entry) => entry.source === "supabase");
  if (firstSupabase < 3 || entries.slice(firstSupabase).some((entry) => entry.source !== "supabase")) {
    errors.push("The canonical stream must contain the three Prisma foundations followed only by Supabase forward migrations.");
  }
  return errors;
}

export function relativeMigrationPath(root: string, path: string) {
  return path.replace(`${resolve(root)}/`, "");
}

export function criticalDrift(diff: string) {
  const lines = diff.split(/\r?\n/);
  const findings: string[] = [];
  let section = "";
  for (const line of lines) {
    if (/^\[(?:\+|-|\*)\]/.test(line)) section = line.trim();
    const item = line.trim();
    if ((section.includes("Added tables") || section.includes("Added enums")) && item.startsWith("- ")) {
      findings.push(`${section}: ${item}`);
    }
    if (section.includes("Removed tables") && item.startsWith("- ") && item !== "- curve_schema_migrations") {
      findings.push(`${section}: ${item}`);
    }
    if (/Removed column|Added column|would be dropped and recreated|Added foreign key|Removed foreign key/.test(line)) {
      findings.push(`${section}: ${line.trim()}`);
    }
  }
  return [...new Set(findings)];
}
