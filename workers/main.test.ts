import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RuntimeConfigurationError } from "@/lib/env";
import { requestWorkerShutdown, resolveWorkerInstanceId, runWorkerLoop } from "./main";

describe("worker loop", () => {
  beforeEach(() => {
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("CURVE_RUNTIME_ROLE", "worker");
    vi.stubEnv("CURVE_DEMO_MODE", "false");
    vi.stubEnv("KANBAN_PERSISTENCE_MODE", "postgres");
    vi.stubEnv("DATABASE_URL_WORKER", "postgresql://curve-worker:password@db.example/curve");
  });

  afterEach(() => vi.unstubAllEnvs());

  it("polls and stops when shutdown is requested", async () => {
    let polls = 0;
    let heartbeats = 0;
    let pollInput: { workerId: string; batchSize: number; concurrency: number; leaseSeconds: number; maxAttempts: number } | undefined;
    await runWorkerLoop({
      poll: async (input) => { pollInput = input; polls += 1; requestWorkerShutdown(); return 1; },
      wait: async () => undefined,
      heartbeat: () => { heartbeats += 1; },
      schedule: async () => undefined,
    });
    expect(polls).toBe(1);
    expect(heartbeats).toBe(1);
    expect(pollInput).toMatchObject({
      batchSize: 50,
      concurrency: 5,
      leaseSeconds: 60,
      maxAttempts: 8,
    });
    expect(pollInput?.workerId).toMatch(/^[A-Za-z0-9_.:-]{1,128}$/);
  });

  it("interrupts an idle poll wait so shutdown does not wait for the next interval", async () => {
    vi.stubEnv("WORKER_POLL_INTERVAL_MS", "60000");
    const startedAt = Date.now();
    const result = runWorkerLoop({
      poll: async () => 0,
      heartbeat: () => undefined,
      schedule: async () => undefined,
    });
    setTimeout(requestWorkerShutdown, 5);
    await result;
    expect(Date.now() - startedAt).toBeLessThan(1_000);
  });

  it("fails before polling when worker configuration is missing", async () => {
    vi.stubEnv("DATABASE_URL_WORKER", "");
    vi.stubEnv("DATABASE_URL", "");
    const poll = vi.fn().mockResolvedValue(0);
    await expect(runWorkerLoop({ poll, schedule: async () => undefined })).rejects.toBeInstanceOf(RuntimeConfigurationError);
    expect(poll).not.toHaveBeenCalled();
  });

  it("uses a validated configured identity or one stable process-unique identity", () => {
    expect(resolveWorkerInstanceId("worker.pod-1:42")).toBe("worker.pod-1:42");
    expect(resolveWorkerInstanceId()).toBe(resolveWorkerInstanceId());
    expect(resolveWorkerInstanceId()).toMatch(/^[A-Za-z0-9_.:-]{1,128}$/);
  });

  it("closes explicitly owned database resources after graceful shutdown", async () => {
    const closeDatabase = vi.fn().mockResolvedValue(undefined);
    const stopTelemetry = vi.fn();
    const startTelemetry = vi.fn(() => stopTelemetry);
    await runWorkerLoop({
      poll: async () => { requestWorkerShutdown(); return 0; },
      heartbeat: () => undefined,
      schedule: async () => undefined,
      closeDatabase,
      startTelemetry,
    });
    expect(startTelemetry).toHaveBeenCalledOnce();
    expect(stopTelemetry).toHaveBeenCalledOnce();
    expect(closeDatabase).toHaveBeenCalledOnce();
  });

  it("closes explicitly owned database resources after a loop failure", async () => {
    const closeDatabase = vi.fn().mockResolvedValue(undefined);
    const failure = new Error("poll failed");
    await expect(runWorkerLoop({
      poll: async () => { throw failure; },
      heartbeat: () => undefined,
      schedule: async () => undefined,
      closeDatabase,
      startTelemetry: () => vi.fn(),
    })).rejects.toBe(failure);
    expect(closeDatabase).toHaveBeenCalledOnce();
  });
});
