import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = process.cwd();
const read = (file: string) => readFileSync(join(root, file), "utf8");

describe("worker operational contracts", () => {
  it("reclaims expired leases with bounded, skip-locked claims", () => {
    const migration = read("supabase/migrations/20260722121000_outbox_lease_recovery.sql").toLowerCase();
    expect(migration).toContain("status = 'processing'");
    expect(migration).toContain("leased_until < now()");
    expect(migration).toContain("for update skip locked");
    expect(migration).toContain("attempts = attempts + 1");
    expect(migration).toContain("greatest(5, least(lease_seconds, 900))");
  });

  it("exposes retry exhaustion and a reproducible worker image command", () => {
    const outbox = read("workers/outbox.ts");
    const deployment = read("deploy/k8s/worker.yaml");
    const dockerfile = read("Dockerfile.worker");
    expect(outbox).toContain('const status = !retryAt || (current?.attempts ?? 0) >= 8 ? "dead_letter" : "pending"');
    expect(outbox).toContain("lastError: error.slice(0, 4_000)");
    expect(outbox).toContain('event: "outbox_failed"');
    expect(outbox).toContain("correlationId: correlation.correlationId");
    expect(outbox).toContain("outbox_event_id: correlation.outboxEventId");
    expect(deployment).toContain('command: ["npm", "run", "worker"]');
    expect(deployment).toContain("CURVE_RUNTIME_ROLE, value: worker");
    expect(dockerfile).toContain("USER curve");
  });
});
