import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { createHash } from "node:crypto";
import { recordRequestDuration, recordSecurityEvent } from "@/lib/observability";

export type ApiErrorCode =
  | "UNAUTHENTICATED" | "FORBIDDEN" | "NOT_FOUND" | "VALIDATION_FAILED" | "CONFLICT" | "RATE_LIMITED" | "INTERNAL_ERROR" | "CONFIGURATION_INVALID"
  | "IDEMPOTENCY_CONFLICT"
  | "PAYLOAD_TOO_LARGE"
  | "WIP_LIMIT_EXCEEDED" | "KANBAN_POLICY_INVALID" | "KANBAN_POLICY_NOT_ACTIVE" | "OVERRIDE_REASON_REQUIRED"
  | "FLOW_VERSION_CONFLICT" | "SLE_NOT_CONFIGURED" | "INSUFFICIENT_FLOW_HISTORY" | "INSUFFICIENT_EVIDENCE";

export function apiError(code: ApiErrorCode, message: string, status: number, requestId: string, details?: unknown) {
  return NextResponse.json({ error: { code, message, requestId, details } }, { status, headers: { "x-request-id": requestId } });
}

export function requestId(headers: Headers) {
  const boundaryId = headers.get("x-curve-request-id");
  if (boundaryId && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(boundaryId)) return boundaryId;
  return crypto.randomUUID();
}

export function clientCorrelationId(headers: Headers) {
  const incoming = headers.get("x-request-id");
  return incoming && /^[a-zA-Z0-9_.:-]{1,128}$/.test(incoming) ? incoming : null;
}

export function idempotencyKey(headers: Headers) {
  const incoming = headers.get("idempotency-key");
  return incoming && /^[a-zA-Z0-9_.:-]{1,256}$/.test(incoming) ? incoming : null;
}

function normalizeJson(value: unknown, seen: WeakSet<object>): unknown {
  if (value === null || typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "bigint") return value.toString();
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map((item) => normalizeJson(item, seen) ?? null);
  if (typeof value === "object") {
    if (seen.has(value)) throw new TypeError("Cannot normalize a circular idempotency payload.");
    seen.add(value);
    const normalized: Record<string, unknown> = {};
    for (const key of Object.keys(value).sort()) {
      const item = (value as Record<string, unknown>)[key];
      if (item !== undefined && typeof item !== "function" && typeof item !== "symbol") normalized[key] = normalizeJson(item, seen);
    }
    seen.delete(value);
    return normalized;
  }
  return null;
}

export function normalizedPayloadHash(payload: unknown) {
  return createHash("sha256").update(JSON.stringify(normalizeJson(payload, new WeakSet()))).digest("hex");
}

function boundedIdentity(value: string, maxLength: number) {
  return value.length <= maxLength ? value : `sha256:${createHash("sha256").update(value).digest("hex")}`;
}

function hex(value: string) {
  return Buffer.from(value, "utf8").toString("hex");
}

/**
 * Produces a database-normalized command envelope. The database trigger stores
 * only the raw-key digest while retaining every authorization and replay
 * binding separately. No client-provided idempotency key is used as a trace ID.
 */
export function scopedIdempotencyKey(
  rawKey: string,
  scope: {
    actorId: string;
    workspaceId: string;
    action: string;
    resourceId: string;
    payload: unknown;
    responseStatus?: number;
  },
) {
  const rawHash = idempotencyKeyHash(rawKey);
  const action = boundedIdentity(scope.action, 120);
  const resource = boundedIdentity(scope.resourceId, 256);
  const responseStatus = scope.responseStatus ?? 200;
  return ["ci1", rawHash, scope.actorId, scope.workspaceId, hex(action), hex(resource), normalizedPayloadHash(scope.payload), String(responseStatus)].join(":");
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
    if (error && typeof error === "object" && "code" in error && error.code === "P2002") {
      const metadata = "meta" in error && error.meta && typeof error.meta === "object" ? error.meta as Record<string, unknown> : {};
      const target = Array.isArray(metadata.target) ? metadata.target.join(",") : String(metadata.target ?? "");
      const isIdempotencyKey = target.includes("key_hash") || target.includes("IdempotencyKey_keyHash_key");
      if (isIdempotencyKey) {
        recordSecurityEvent("idempotency_conflict", { reason: "unique_key_race", request_id: id });
        const response = apiError("IDEMPOTENCY_CONFLICT", "The idempotency key is already bound to another command.", 409, id, { reason: "unique_key_race" });
        recordRequestDuration(performance.now() - startedAt, id, response.status);
        return response;
      }
    }
    if (error && typeof error === "object" && "code" in error && typeof error.code === "string") {
      const code = error.code as ApiErrorCode;
      const status = code === "UNAUTHENTICATED" ? 401 : code === "FORBIDDEN" ? 403 : code === "CONFIGURATION_INVALID" ? 503 : code === "RATE_LIMITED" ? 429 : code === "PAYLOAD_TOO_LARGE" ? 413 : code === "FLOW_VERSION_CONFLICT" || code === "CONFLICT" || code === "IDEMPOTENCY_CONFLICT" ? 409 : code === "WIP_LIMIT_EXCEEDED" ? 422 : code === "KANBAN_POLICY_NOT_ACTIVE" || code === "NOT_FOUND" ? 404 : 422;
      const response = apiError(code, error instanceof Error ? error.message : "The request could not be completed.", status, id, "details" in error ? error.details : undefined); recordRequestDuration(performance.now() - startedAt, id, response.status); return response;
    }
    console.error(JSON.stringify({ level: "error", request_id: id, event: "api_request_failed", error: error instanceof Error ? error.message : "Unknown error" }));
    const response = apiError("INTERNAL_ERROR", "The request could not be completed.", 500, id); recordRequestDuration(performance.now() - startedAt, id, response.status); return response;
  }
}
