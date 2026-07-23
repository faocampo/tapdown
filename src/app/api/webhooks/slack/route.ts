import { NextRequest, NextResponse } from "next/server";
import { apiError, readRequestBody, requestId } from "@/lib/api";
import { verifySlackSignature } from "@/modules/integrations/signatures";
import { normalizeSlackWebhook, persistWebhookEvent } from "@/modules/integrations/webhook-runtime";

export async function POST(request: NextRequest) {
  const id = requestId(request.headers);
  let body: string;
  try { body = await readRequestBody(request, 1_048_576); }
  catch (error) { if (error && typeof error === "object" && "code" in error && error.code === "PAYLOAD_TOO_LARGE") return apiError("PAYLOAD_TOO_LARGE", "Webhook body exceeds the 1 MiB limit.", 413, id); throw error; }
  const valid = verifySlackSignature({ body, timestamp: request.headers.get("x-slack-request-timestamp"), signature: request.headers.get("x-slack-signature"), secret: process.env.SLACK_SIGNING_SECRET });
  if (!valid) return apiError("FORBIDDEN", "Webhook signature is invalid.", 403, id);
  let payload: { type?: string; challenge?: string; event_id?: string } & Record<string, unknown>;
  try { payload = JSON.parse(body) as { type?: string; challenge?: string; event_id?: string } & Record<string, unknown>; } catch { return apiError("VALIDATION_FAILED", "Webhook body is not valid JSON.", 422, id); }
  if (payload.type === "url_verification") return NextResponse.json({ challenge: payload.challenge });
  const providerEventId = payload.event_id ?? request.headers.get("x-slack-request-id") ?? crypto.randomUUID();
  let receipt;
  try {
    receipt = await persistWebhookEvent({ provider: "slack", workspaceId: process.env.SLACK_WEBHOOK_WORKSPACE_ID ?? "", providerEventId, payload, normalized: normalizeSlackWebhook(payload), requestId: id, verificationResult: "verified" });
  } catch (error) {
    const code = error && typeof error === "object" && "code" in error && error.code === "CONFLICT" ? "CONFLICT" : "CONFIGURATION_INVALID";
    return apiError(code, error instanceof Error ? error.message : "Webhook persistence failed.", code === "CONFLICT" ? 409 : 503, id);
  }
  return NextResponse.json({ accepted: receipt.status === "accepted" || receipt.status === "duplicate" || receipt.status === "suppressed", status: receipt.status, providerEventId }, { status: 202, headers: { "x-request-id": id } });
}
