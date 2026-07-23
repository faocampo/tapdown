export function contentSecurityPolicy(nonce: string) {
  const normalized = nonce.trim();
  if (!normalized || !/^[A-Za-z0-9_-]{16,128}$/.test(normalized)) throw new Error("A valid CSP nonce is required.");
  return [
    "default-src 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    "frame-ancestors 'none'",
    "form-action 'self'",
    `script-src 'self' 'nonce-${normalized}' 'strict-dynamic'`,
    `style-src 'self' 'nonce-${normalized}'`,
    "style-src-attr 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "font-src 'self' data:",
    "connect-src 'self' https: wss:",
  ].join("; ");
}

export function applySecurityHeaders(response: Response, nonce: string, secureTransport: boolean) {
  response.headers.set("content-security-policy", contentSecurityPolicy(nonce));
  response.headers.set("x-content-type-options", "nosniff");
  response.headers.set("referrer-policy", "strict-origin-when-cross-origin");
  response.headers.set("x-frame-options", "DENY");
  response.headers.set("permissions-policy", "camera=(), microphone=(), geolocation=()");
  if (secureTransport) response.headers.set("strict-transport-security", "max-age=31536000; includeSubDomains");
  return response;
}
