import { NextRequest, NextResponse } from "next/server";
import { apiError, readRequestBody, requestId } from "@/lib/api";
import { extractIssueIdentifiers } from "@/modules/work/domain/rules";
import { verifyGitLabToken } from "@/modules/integrations/signatures";
import { normalizeGitLabWebhook, persistWebhookEvent } from "@/modules/integrations/webhook-runtime";

export async function POST(request: NextRequest) {
  const id = requestId(request.headers);
  if (!verifyGitLabToken(request.headers.get("x-gitlab-token"), process.env.GITLAB_WEBHOOK_SECRET)) return apiError("FORBIDDEN", "Webhook signature is invalid.", 403, id);
  let body: string;
  try { body = await readRequestBody(request, 1_048_576); }
  catch (error) { if (error && typeof error === "object" && "code" in error && error.code === "PAYLOAD_TOO_LARGE") return apiError("PAYLOAD_TOO_LARGE", "Webhook body exceeds the 1 MiB limit.", 413, id); throw error; }
  let payload: Record<string, unknown>;
  try { payload = JSON.parse(body) as Record<string, unknown>; } catch { return apiError("VALIDATION_FAILED", "Webhook body is not valid JSON.", 422, id); }
  const providerEventId = request.headers.get("x-gitlab-event-uuid") ?? crypto.randomUUID();
  const normalized = normalizeGitLabWebhook(payload);
  const identifiers = extractIssueIdentifiers(JSON.stringify(normalized));
  const workspaceId = process.env.GITLAB_WEBHOOK_WORKSPACE_ID;
  let receipt;
  try {
    receipt = await persistWebhookEvent({ provider: "gitlab", workspaceId: workspaceId ?? "", providerEventId, payload, normalized: { ...normalized, identifiers }, requestId: id, verificationResult: "verified" });
  } catch (error) {
    const code = error && typeof error === "object" && "code" in error && error.code === "CONFLICT" ? "CONFLICT" : "CONFIGURATION_INVALID";
    return apiError(code, error instanceof Error ? error.message : "Webhook persistence failed.", code === "CONFLICT" ? 409 : 503, id);
  }
  return NextResponse.json({ accepted: receipt.status === "accepted" || receipt.status === "duplicate", status: receipt.status, providerEventId, identifiers }, { status: 202, headers: { "x-request-id": id } });
}
