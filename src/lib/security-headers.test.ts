import { describe, expect, it } from "vitest";
import { applySecurityHeaders, contentSecurityPolicy } from "./security-headers";

describe("security response headers", () => {
  it("builds a nonce-bound CSP without allowing executable inline code", () => {
    const policy = contentSecurityPolicy("nonce_1234567890123456");
    expect(policy).toContain("script-src 'self' 'nonce-nonce_1234567890123456' 'strict-dynamic'");
    expect(policy).toContain("style-src-attr 'unsafe-inline'");
    expect(policy).not.toContain("script-src 'unsafe-inline'");
  });

  it("adds HSTS only when the request uses trusted HTTPS", () => {
    const secure = applySecurityHeaders(new Response("ok"), "nonce_1234567890123456", true);
    const local = applySecurityHeaders(new Response("ok"), "nonce_1234567890123456", false);
    expect(secure.headers.get("strict-transport-security")).toContain("max-age=31536000");
    expect(local.headers.get("strict-transport-security")).toBeNull();
    expect(secure.headers.get("content-security-policy")).toContain("nonce-nonce_1234567890123456");
  });
});
