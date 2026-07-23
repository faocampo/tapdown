import { describe, expect, it } from "vitest";
import { NextResponse } from "next/server";
import { ApiPayloadTooLargeError, idempotencyKey, idempotencyKeyHash, isCrossOriginMutation, readRequestBody, scopedIdempotencyKey, withApiErrorBoundary } from "./api";

describe("API request identity", () => {
  it("accepts bounded idempotency keys and rejects malformed values", () => {
    expect(idempotencyKey(new Headers({ "idempotency-key": "transition-1" }))).toBe("transition-1");
    expect(idempotencyKey(new Headers({ "idempotency-key": "bad key" }))).toBeNull();
    expect(idempotencyKey(new Headers())).toBeNull();
  });

  it("binds idempotency to the actor, resource, action, and workspace", () => {
    const scope = { actorId: "user-1", workspaceId: "workspace-1", action: "issue.transition", resourceId: "issue-1", payload: { toStateId: "done" } };
    expect(scopedIdempotencyKey("same-key", scope)).toHaveLength(64);
    expect(scopedIdempotencyKey("same-key", scope)).not.toBe(scopedIdempotencyKey("same-key", { ...scope, actorId: "user-2" }));
    expect(scopedIdempotencyKey("same-key", scope)).not.toBe(scopedIdempotencyKey("same-key", { ...scope, resourceId: "issue-2" }));
    expect(scopedIdempotencyKey("same-key", scope)).toBe(scopedIdempotencyKey("same-key", { ...scope, payload: { toStateId: "blocked" } }));
  });

  it("keeps the key identity stable so payload changes can be rejected", () => {
    expect(idempotencyKeyHash("same-key")).toBe(idempotencyKeyHash("same-key"));
    expect(idempotencyKeyHash("same-key")).not.toBe(idempotencyKeyHash("other-key"));
  });

  it("reads request bodies with a byte ceiling", async () => {
    const request = new Request("http://curve.test", { method: "POST", body: JSON.stringify({ value: "ok" }) });
    await expect(readRequestBody(request, 128)).resolves.toContain("ok");
    const oversized = new Request("http://curve.test", { method: "POST", body: "0123456789" });
    await expect(readRequestBody(oversized, 5)).rejects.toBeInstanceOf(ApiPayloadTooLargeError);
  });

  it("rejects cross-origin cookie mutations but allows same-origin and bearer requests", () => {
    expect(isCrossOriginMutation(new Request("https://curve.test/api/v1/issues", { method: "POST", headers: { origin: "https://evil.test" } }), "https://curve.test")).toBe(true);
    expect(isCrossOriginMutation(new Request("https://curve.test/api/v1/issues", { method: "POST", headers: { origin: "https://curve.test/" } }), "https://curve.test")).toBe(false);
    expect(isCrossOriginMutation(new Request("https://curve.test/api/mcp", { method: "POST", headers: { origin: "https://evil.test", authorization: "Bearer token" } }), "https://curve.test")).toBe(false);
    expect(isCrossOriginMutation(new Request("https://curve.test/api/v1/issues", { method: "GET", headers: { origin: "https://evil.test" } }), "https://curve.test")).toBe(false);
    expect(isCrossOriginMutation(new Request("https://curve.test/api/v1/issues", { method: "POST", headers: { "sec-fetch-site": "cross-site" } }), "https://curve.test")).toBe(true);
  });

  it("normalizes configuration and authentication failures with stable request IDs", async () => {
    const configurationError = Object.assign(new Error("The application runtime configuration is invalid."), {
      code: "CONFIGURATION_INVALID",
      issues: ["DATABASE_URL_WEB", "APP_ENCRYPTION_KEY"],
    });
    const unavailable = await withApiErrorBoundary(async () => { throw configurationError; }, "request-config");
    expect(unavailable.status).toBe(503);
    expect(unavailable.headers.get("x-request-id")).toBe("request-config");
    const unavailableBody = await unavailable.json();
    expect(unavailableBody).toEqual({
      error: {
        code: "CONFIGURATION_INVALID",
        message: "The application runtime configuration is invalid.",
        requestId: "request-config",
      },
    });
    expect(JSON.stringify(unavailableBody)).not.toContain("DATABASE_URL_WEB");

    const unauthenticated = await withApiErrorBoundary(async () => {
      throw Object.assign(new Error("Authentication is required."), { code: "UNAUTHENTICATED" });
    }, "request-auth");
    expect(unauthenticated.status).toBe(401);
    await expect(unauthenticated.json()).resolves.toMatchObject({ error: { code: "UNAUTHENTICATED", requestId: "request-auth" } });
  });

  it("preserves successful typed responses through the API boundary", async () => {
    const response = await withApiErrorBoundary(async () => NextResponse.json({ data: true }), "request-ok");
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ data: true });
  });
});
