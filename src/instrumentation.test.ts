import { beforeEach, describe, expect, it, vi } from "vitest";
import { getDbPoolSnapshot } from "@/lib/db";
import { getWebRuntimeEnvironment } from "@/lib/env";
import { startDbTelemetryReporter } from "@/lib/observability";
import { startWebDatabaseTelemetry } from "./instrumentation-node";

vi.mock("@/lib/db", () => ({ getDbPoolSnapshot: vi.fn() }));
vi.mock("@/lib/env", () => ({ getWebRuntimeEnvironment: vi.fn() }));
vi.mock("@/lib/observability", () => ({ startDbTelemetryReporter: vi.fn() }));

describe("web instrumentation", () => {
  beforeEach(() => {
    vi.mocked(getWebRuntimeEnvironment).mockReset();
    vi.mocked(startDbTelemetryReporter).mockReset();
  });

  it("starts one bounded database telemetry reporter for Postgres web runtime", async () => {
    vi.mocked(getWebRuntimeEnvironment).mockReturnValue({
      KANBAN_PERSISTENCE_MODE: "postgres",
      DB_TELEMETRY_INTERVAL_MS: 60_000,
    } as never);
    startWebDatabaseTelemetry();
    expect(startDbTelemetryReporter).toHaveBeenCalledWith({
      role: "web",
      intervalMs: 60_000,
      samplePool: getDbPoolSnapshot,
    });
  });

  it("does not start database telemetry for demo runtime", async () => {
    vi.mocked(getWebRuntimeEnvironment).mockReturnValue({
      KANBAN_PERSISTENCE_MODE: "demo",
      DB_TELEMETRY_INTERVAL_MS: 60_000,
    } as never);
    startWebDatabaseTelemetry();
    expect(startDbTelemetryReporter).not.toHaveBeenCalled();
  });
});
