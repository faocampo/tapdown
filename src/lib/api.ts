import { NextResponse } from "next/server";
import { ZodError } from "zod";

export type ApiErrorCode = "UNAUTHENTICATED" | "FORBIDDEN" | "NOT_FOUND" | "VALIDATION_FAILED" | "CONFLICT" | "RATE_LIMITED" | "INTERNAL_ERROR";

export function apiError(code: ApiErrorCode, message: string, status: number, requestId: string, details?: unknown) {
  return NextResponse.json({ error: { code, message, requestId, details } }, { status, headers: { "x-request-id": requestId } });
}

export function requestId(headers: Headers) {
  const incoming = headers.get("x-request-id");
  return incoming && /^[a-zA-Z0-9_.:-]{1,128}$/.test(incoming) ? incoming : crypto.randomUUID();
}

export async function withApiErrorBoundary(handler: () => Promise<NextResponse>, id: string) {
  try { return await handler(); }
  catch (error) {
    if (error instanceof ZodError) return apiError("VALIDATION_FAILED", "Request validation failed.", 422, id, error.flatten());
    console.error(JSON.stringify({ level: "error", request_id: id, event: "api_request_failed", error: error instanceof Error ? error.message : "Unknown error" }));
    return apiError("INTERNAL_ERROR", "The request could not be completed.", 500, id);
  }
}
