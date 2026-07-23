import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RuntimeConfigurationError } from "@/lib/env";
import { requestWorkerShutdown, runWorkerLoop } from "./main";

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
    await runWorkerLoop({
      poll: async () => { polls += 1; requestWorkerShutdown(); return 1; },
      wait: async () => undefined,
      heartbeat: () => { heartbeats += 1; },
      schedule: async () => undefined,
    });
    expect(polls).toBe(1);
    expect(heartbeats).toBe(1);
  });

  it("fails before polling when worker configuration is missing", async () => {
    vi.stubEnv("DATABASE_URL_WORKER", "");
    vi.stubEnv("DATABASE_URL", "");
    const poll = vi.fn().mockResolvedValue(0);
    await expect(runWorkerLoop({ poll, schedule: async () => undefined })).rejects.toBeInstanceOf(RuntimeConfigurationError);
    expect(poll).not.toHaveBeenCalled();
  });
});
