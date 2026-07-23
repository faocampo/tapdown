import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { getWebRuntimeEnvironment, RuntimeConfigurationError } from "@/lib/env";
import { GET as callback } from "./callback/route";
import { GET as google } from "./google/route";
import { POST as password } from "./password/route";

vi.mock("@/lib/env", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/env")>();
  return { ...actual, getWebRuntimeEnvironment: vi.fn() };
});
vi.mock("@/lib/auth/server", () => ({ createSupabaseServerClient: vi.fn() }));

describe("authentication route configuration", () => {
  beforeEach(() => {
    vi.mocked(getWebRuntimeEnvironment).mockReset();
    vi.mocked(getWebRuntimeEnvironment).mockImplementation(() => {
      throw new RuntimeConfigurationError(["NEXT_PUBLIC_SUPABASE_URL"]);
    });
  });

  it.each([
    ["password", () => password(new NextRequest("https://curve.test/auth/password", { method: "POST", headers: { "x-request-id": "request-password" } }))],
    ["google", () => google(new NextRequest("https://curve.test/auth/google", { headers: { "x-request-id": "request-google" } }))],
    ["callback", () => callback(new NextRequest("https://curve.test/auth/callback", { headers: { "x-request-id": "request-callback" } }))],
  ])("fails the %s route closed with a typed response", async (_name, invoke) => {
    const response = await invoke();
    expect(response.status).toBe(503);
    const payload = await response.json();
    expect(payload.error.code).toBe("CONFIGURATION_INVALID");
    expect(payload.error.requestId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(payload.error.requestId).not.toContain("request-");
    expect(JSON.stringify(payload)).not.toContain("NEXT_PUBLIC_SUPABASE_URL");
  });
});
