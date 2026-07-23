import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { createHash } from "node:crypto";
import { recordRequestDuration } from "@/lib/observability";

export type ApiErrorCode =
  | "UNAUTHENTICATED" | "FORBIDDEN" | "NOT_FOUND" | "VALIDATION_FAILED" | "CONFLICT" | "RATE_LIMITED" | "INTERNAL_ERROR" | "CONFIGURATION_INVALID"
  | "PAYLOAD_TOO_LARGE"
  | "WIP_LIMIT_EXCEEDED" | "KANBAN_POLICY_INVALID" | "KANBAN_POLICY_NOT_ACTIVE" | "OVERRIDE_REASON_REQUIRED"
  | "FLOW_VERSION_CONFLICT" | "SLE_NOT_CONFIGURED" | "INSUFFICIENT_FLOW_HISTORY";

export function apiError(code: ApiErrorCode, message: string, status: number, requestId: string, details?: unknown) {
  return NextResponse.json({ error: { code, message, requestId, details } }, { status, headers: { "x-request-id": requestId } });
}

export function requestId(headers: Headers) {
  const incoming = headers.get("x-request-id");
  return incoming && /^[a-zA-Z0-9_.:-]{1,128}$/.test(incoming) ? incoming : crypto.randomUUID();
}

export function idempotencyKey(headers: Headers) {
  const incoming = headers.get("idempotency-key");
  return incoming && /^[a-zA-Z0-9_.:-]{1,256}$/.test(incoming) ? incoming : null;
}

export function scopedIdempotencyKey(rawKey: string, scope: { actorId: string; workspaceId: string; action: string; resourceId: string; payload: unknown }) {
  return createHash("sha256").update(JSON.stringify({ rawKey, actorId: scope.actorId, workspaceId: scope.workspaceId, action: scope.action, resourceId: scope.resourceId })).digest("hex");
}

export function idempotencyKeyHash(rawKey: string) {
  return createHash("sha256").update(rawKey).digest("hex");
}

/** Reject browser cookie mutations that originate from another site while allowing bearer clients. */
export function isCrossOriginMutation(request: Pick<Request, "method" | "headers" | "url">, trustedOrigin?: string) {
  if (["GET", "HEAD", "OPTIONS"].includes(request.method.toUpperCase())) return false;
  if (request.headers.get("authorization")?.trim()) return false;
  const expectedOrigin = new URL(trustedOrigin ?? request.url).origin;
  const origin = request.headers.get("origin");
  if (origin) return origin.replace(/\/$/, "") !== expectedOrigin;
  return request.headers.get("sec-fetch-site") === "cross-site";
}

export class ApiPayloadTooLargeError extends Error {
  readonly code = "PAYLOAD_TOO_LARGE" as const;
  readonly details: { maxBytes: number };

  constructor(maxBytes: number) {
    super(`The request body exceeds the ${maxBytes}-byte limit.`);
    this.name = "ApiPayloadTooLargeError";
    this.details = { maxBytes };
  }
}

/** Read a request body with a byte ceiling before JSON parsing or signature work. */
export async function readRequestBody(request: Request, maxBytes: number) {
  const declaredLength = request.headers.get("content-length");
  if (declaredLength && Number.isFinite(Number(declaredLength)) && Number(declaredLength) > maxBytes) throw new ApiPayloadTooLargeError(maxBytes);
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      total += next.value.byteLength;
      if (total > maxBytes) throw new ApiPayloadTooLargeError(maxBytes);
      chunks.push(next.value);
    }
  } finally {
    reader.releaseLock();
  }
  const body = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { body.set(chunk, offset); offset += chunk.byteLength; }
  return new TextDecoder().decode(body);
}

export async function withApiErrorBoundary(handler: () => Promise<NextResponse>, id: string) {
  const startedAt = performance.now();
  try {
    const response = await handler();
    recordRequestDuration(performance.now() - startedAt, id, response.status);
    response.headers.set("x-request-duration-ms", String(Math.round(performance.now() - startedAt)));
    return response;
  }
  catch (error) {
    if (error instanceof ZodError) { const response = apiError("VALIDATION_FAILED", "Request validation failed.", 422, id, error.flatten()); recordRequestDuration(performance.now() - startedAt, id, response.status); return response; }
    if (error && typeof error === "object" && "code" in error && typeof error.code === "string") {
      const code = error.code as ApiErrorCode;
      const status = code === "UNAUTHENTICATED" ? 401 : code === "FORBIDDEN" ? 403 : code === "CONFIGURATION_INVALID" ? 503 : code === "RATE_LIMITED" ? 429 : code === "PAYLOAD_TOO_LARGE" ? 413 : code === "FLOW_VERSION_CONFLICT" || code === "CONFLICT" ? 409 : code === "WIP_LIMIT_EXCEEDED" ? 422 : code === "KANBAN_POLICY_NOT_ACTIVE" || code === "NOT_FOUND" ? 404 : 422;
      const response = apiError(code, error instanceof Error ? error.message : "The request could not be completed.", status, id, "details" in error ? error.details : undefined); recordRequestDuration(performance.now() - startedAt, id, response.status); return response;
    }
    console.error(JSON.stringify({ level: "error", request_id: id, event: "api_request_failed", error: error instanceof Error ? error.message : "Unknown error" }));
    const response = apiError("INTERNAL_ERROR", "The request could not be completed.", 500, id); recordRequestDuration(performance.now() - startedAt, id, response.status); return response;
  }
}
