import { beforeEach, describe, expect, it, vi } from "vitest";
import { createServerClient } from "@supabase/ssr";
import { NextRequest } from "next/server";
import { getWebRuntimeEnvironment, RuntimeConfigurationError } from "@/lib/env";
import { proxy } from "./proxy";

vi.mock("@supabase/ssr", () => ({ createServerClient: vi.fn() }));
vi.mock("@/lib/env", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/env")>();
  return { ...actual, getWebRuntimeEnvironment: vi.fn() };
});

const validEnvironment = {
  CURVE_DEMO_MODE: false,
  NEXT_PUBLIC_APP_URL: "https://curve.test",
  NEXT_PUBLIC_SUPABASE_URL: "https://curve.supabase.co",
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "publishable-key",
  ALLOWED_GOOGLE_DOMAIN: undefined,
};

describe("web request boundary", () => {
  beforeEach(() => {
    vi.mocked(getWebRuntimeEnvironment).mockReset();
    vi.mocked(createServerClient).mockReset();
    vi.mocked(getWebRuntimeEnvironment).mockReturnValue(validEnvironment as never);
  });

  it("returns a typed, secret-free configuration failure", async () => {
    vi.mocked(getWebRuntimeEnvironment).mockImplementation(() => {
      throw new RuntimeConfigurationError(["NEXT_PUBLIC_SUPABASE_URL", "DATABASE_URL_WEB"]);
    });
    const response = await proxy(new NextRequest("https://curve.test/api/v1/issues", {
      headers: { "x-request-id": "request-proxy-config" },
    }));
    expect(response.status).toBe(503);
    const payload = await response.json();
    expect(payload).toEqual({
      error: {
        code: "CONFIGURATION_INVALID",
        message: "The application runtime configuration is invalid.",
        requestId: "request-proxy-config",
      },
    });
    expect(JSON.stringify(payload)).not.toContain("DATABASE_URL_WEB");
  });

  it("returns a bounded typed response before reading an oversized API body", async () => {
    const response = await proxy(new NextRequest("https://curve.test/api/v1/issues", {
      method: "POST",
      headers: {
        "content-length": "1048577",
        origin: "https://curve.test",
        "x-request-id": "request-proxy-size",
      },
    }));
    expect(response.status).toBe(413);
    await expect(response.json()).resolves.toMatchObject({
      error: { code: "PAYLOAD_TOO_LARGE", requestId: "request-proxy-size" },
    });
  });

  it("redirects an invalid workspace cookie to login without serving workspace data", async () => {
    vi.mocked(createServerClient).mockReturnValue({
      auth: { getClaims: vi.fn().mockResolvedValue({ data: { claims: null }, error: new Error("Invalid cookie") }) },
    } as never);
    const response = await proxy(new NextRequest("https://curve.test/w/curve/my-work"));
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toContain("/login?next=%2Fw%2Fcurve%2Fmy-work");
  });
});
