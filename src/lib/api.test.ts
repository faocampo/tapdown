import { describe, expect, it } from "vitest";
import { ApiPayloadTooLargeError, idempotencyKey, idempotencyKeyHash, isCrossOriginMutation, readRequestBody, scopedIdempotencyKey } from "./api";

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
});
