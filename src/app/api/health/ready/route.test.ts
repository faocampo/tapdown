import { beforeEach, describe, expect, it, vi } from "vitest";
import { getPrisma } from "@/lib/db";
import { getWebRuntimeEnvironment, RuntimeConfigurationError } from "@/lib/env";
import { GET } from "./route";

vi.mock("@/lib/db", () => ({ getPrisma: vi.fn() }));
vi.mock("@/lib/env", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/env")>();
  return { ...actual, getWebRuntimeEnvironment: vi.fn() };
});

describe("readiness endpoint", () => {
  beforeEach(() => {
    vi.mocked(getPrisma).mockReset();
    vi.mocked(getWebRuntimeEnvironment).mockReset();
  });

  it("checks persistence without exposing pool or query telemetry", async () => {
    const query = vi.fn().mockResolvedValue([{ "?column?": 1 }]);
    vi.mocked(getWebRuntimeEnvironment).mockReturnValue({ KANBAN_PERSISTENCE_MODE: "postgres" } as never);
    vi.mocked(getPrisma).mockReturnValue({ $queryRaw: query } as never);
    const response = await GET();
    expect(response.status).toBe(200);
    expect(query).toHaveBeenCalledOnce();
    await expect(response.json()).resolves.toEqual({ status: "ready" });
  });

  it("returns a stable, secret-free configuration failure", async () => {
    vi.mocked(getWebRuntimeEnvironment).mockImplementation(() => {
      throw new RuntimeConfigurationError(["DATABASE_URL_WEB", "APP_ENCRYPTION_KEY"]);
    });
    const response = await GET();
    expect(response.status).toBe(503);
    const payload = await response.json();
    expect(payload).toEqual({ status: "not_ready", code: "CONFIGURATION_INVALID" });
    expect(JSON.stringify(payload)).not.toContain("DATABASE_URL_WEB");
    expect(JSON.stringify(payload)).not.toContain("APP_ENCRYPTION_KEY");
  });
});
