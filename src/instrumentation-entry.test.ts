import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { register } from "./instrumentation";
import { startWebDatabaseTelemetry } from "./instrumentation-node";

vi.mock("./instrumentation-node", () => ({ startWebDatabaseTelemetry: vi.fn() }));

describe("instrumentation runtime boundary", () => {
  beforeEach(() => vi.mocked(startWebDatabaseTelemetry).mockReset());
  afterEach(() => vi.unstubAllEnvs());

  it("loads database instrumentation only in the Node runtime", async () => {
    vi.stubEnv("NEXT_RUNTIME", "edge");
    await register();
    expect(startWebDatabaseTelemetry).not.toHaveBeenCalled();

    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    await register();
    expect(startWebDatabaseTelemetry).toHaveBeenCalledOnce();
  });
});
