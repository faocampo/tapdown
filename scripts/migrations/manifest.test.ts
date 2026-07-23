import { describe, expect, it } from "vitest";
import { criticalDrift, loadCanonicalMigrations, verifyCanonicalManifest } from "./manifest";

describe("canonical database migration manifest", () => {
  it("uses one immutable Prisma baseline followed by every Supabase migration in stable order", () => {
    const entries = loadCanonicalMigrations();
    expect(verifyCanonicalManifest(entries)).toEqual([]);
    expect(entries[0]).toMatchObject({ id: "prisma:20260721000000_baseline", source: "prisma-foundation" });
    expect(entries.slice(0, 3).every((entry) => entry.source === "prisma-foundation")).toBe(true);
    expect(entries.slice(3).every((entry) => entry.source === "supabase")).toBe(true);
    expect(entries.at(-1)?.id).toBe("supabase:20260727300000_schema_contract_reconciliation");
    expect(new Set(entries.map((entry) => entry.id)).size).toBe(entries.length);
    expect(entries.every((entry) => /^[a-f0-9]{64}$/.test(entry.checksum))).toBe(true);
  });

  it("rejects duplicate and reordered migration entries", () => {
    const entries = loadCanonicalMigrations();
    const invalid = [entries[0], entries[2], entries[1], entries[1]];
    expect(verifyCanonicalManifest(invalid)).toEqual(expect.arrayContaining([
      expect.stringContaining("Out-of-order"),
      expect.stringContaining("Duplicate migration id"),
    ]));
  });

  it("separates contract drift from the operational ledger and index metadata", () => {
    expect(criticalDrift("[-] Removed tables\n  - curve_schema_migrations\n[*] Changed the `issues` table\n  [*] Renamed index `a` to `b`")).toEqual([]);
    expect(criticalDrift("[+] Added tables\n  - missing_table\n[*] Changed the `issues` table\n  [+] Added column `missing`")).toEqual([
      "[+] Added tables: - missing_table",
      "[*] Changed the `issues` table: [+] Added column `missing`",
    ]);
  });
});
