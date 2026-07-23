import { beforeEach, describe, expect, it, vi } from "vitest";
import { createClient } from "@supabase/supabase-js";
import { getWebRuntimeEnvironment, RuntimeConfigurationError } from "@/lib/env";
import { handleMcpRequest } from "./route";

vi.mock("@supabase/supabase-js", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/env", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/env")>();
  return {
    ...actual,
    getWebRuntimeEnvironment: vi.fn(() => ({
      CURVE_DEMO_MODE: false,
      NEXT_PUBLIC_SUPABASE_URL: "https://curve.supabase.co",
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "publishable-key",
    })),
  };
});

describe("MCP transport authentication", () => {
  beforeEach(() => {
    vi.mocked(createClient).mockReset();
    vi.mocked(getWebRuntimeEnvironment).mockReset();
    vi.mocked(getWebRuntimeEnvironment).mockReturnValue({
      CURVE_DEMO_MODE: false,
      NEXT_PUBLIC_SUPABASE_URL: "https://curve.supabase.co",
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "publishable-key",
    } as never);
  });

  it("fails closed before bearer processing when web configuration is invalid", async () => {
    vi.mocked(getWebRuntimeEnvironment).mockImplementation(() => {
      throw new RuntimeConfigurationError(["NEXT_PUBLIC_SUPABASE_URL"]);
    });
    const response = await handleMcpRequest(new Request("https://curve.test/api/mcp", {
      headers: { authorization: "Bearer token", "x-request-id": "request-mcp-config" },
    }));
    expect(response.status).toBe(503);
    const payload = await response.json();
    expect(payload).toMatchObject({ error: { code: "CONFIGURATION_INVALID" } });
    expect(payload.error.requestId).toMatch(/^[0-9a-f-]{36}$/);
    expect(payload.error.requestId).not.toBe("request-mcp-config");
    expect(JSON.stringify(payload)).not.toContain("NEXT_PUBLIC_SUPABASE_URL");
    expect(createClient).not.toHaveBeenCalled();
  });

  it("returns a typed unauthenticated response when the bearer token is absent", async () => {
    const response = await handleMcpRequest(new Request("https://curve.test/api/mcp", { headers: { "x-request-id": "request-mcp-1" } }));
    expect(response.status).toBe(401);
    expect(response.headers.get("x-request-id")).toMatch(/^[0-9a-f-]{36}$/);
    expect(response.headers.get("x-request-id")).not.toBe("request-mcp-1");
    expect(response.headers.get("www-authenticate")).toBe("Bearer");
    const payload = await response.json();
    expect(payload).toMatchObject({ error: { code: "UNAUTHENTICATED", message: "A workspace-scoped bearer token is required." } });
    expect(payload.error.requestId).toBe(response.headers.get("x-request-id"));
  });

  it("returns the same stable denial for an invalid bearer token", async () => {
    vi.mocked(createClient).mockReturnValue({
      auth: { getUser: vi.fn().mockResolvedValue({ data: { user: null }, error: new Error("Invalid token") }) },
    } as never);
    const response = await handleMcpRequest(new Request("https://curve.test/api/mcp", {
      headers: { authorization: "Bearer invalid-token", "x-request-id": "request-mcp-2" },
    }));
    expect(response.status).toBe(401);
    const payload = await response.json();
    expect(payload).toMatchObject({ error: { code: "UNAUTHENTICATED" } });
    expect(payload.error.requestId).toMatch(/^[0-9a-f-]{36}$/);
    expect(payload.error.requestId).not.toBe("request-mcp-2");
  });
});
