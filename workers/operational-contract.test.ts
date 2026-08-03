import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = process.cwd();
const read = (file: string) => readFileSync(join(root, file), "utf8");

describe("worker operational contracts", () => {
  it("reclaims expired leases with bounded, fenced, skip-locked claims", () => {
    const migration = read("supabase/migrations/20260728100000_outbox_lease_fencing.sql").toLowerCase();
    expect(migration).toContain("status = 'processing'");
    expect(migration).toContain("leased_until < now()");
    expect(migration).toContain("for update skip locked");
    expect(migration).toContain("attempts = event.attempts + 1");
    expect(migration).toContain("greatest(5, least(lease_seconds, 900))");
    expect(migration).toContain("lease_owner = worker_id");
    expect(migration).toContain("attempts >= bounded_max_attempts");
    expect(migration).toContain("status = 'dead_letter'");
  });

  it("fences retry outcomes and exposes a reproducible worker image command", () => {
    const outbox = read("workers/outbox.ts");
    const main = read("workers/main.ts");
    const deployment = read("deploy/k8s/worker.yaml");
    const dockerfile = read("Dockerfile.worker");
    expect(outbox).toContain("and lease_owner = ${leaseOwner}");
    expect(outbox).toContain("and leased_until > now()");
    expect(outbox).toContain("sanitizeWorkerDiagnostic(error)");
    expect(outbox).toContain("processWithConcurrency(events, concurrency");
    expect(main).toContain("WORKER_SHUTDOWN_GRACE_MS");
    expect(main).toContain("WORKER_CONCURRENCY");
    expect(outbox).toContain('"outbox_failed"');
    expect(outbox).toContain("correlation_id: correlation.correlationId");
    expect(outbox).toContain("outbox_event_id: correlation.outboxEventId");
    expect(deployment).toContain('command: ["npm", "run", "worker"]');
    expect(deployment).toContain("CURVE_RUNTIME_ROLE, value: worker");
    expect(dockerfile).toContain("FROM node:22-alpine@sha256:");
    expect(dockerfile).toContain("npm prune --omit=dev");
    expect(dockerfile).toContain("USER curve");
  });

  it("rebuilds flow projections from evidence instead of incrementing outbox counters", () => {
    const outbox = read("workers/outbox.ts");
    const handlers = read("workers/index.ts");
    expect(outbox).not.toContain("kanbanMetricDaily");
    expect(outbox).not.toContain("increment:");
    expect(handlers).toContain('"issue.created": rebuildMetricProjection');
    expect(handlers).toContain('"kanban.issue.transitioned": rebuildMetricProjection');
    expect(handlers).toContain('"kanban.block.created": rebuildMetricProjection');
    expect(handlers).toContain('"kanban.block.resolved": rebuildMetricProjection');
  });
});
