import { NextRequest, NextResponse } from "next/server";
import { apiError, requestId } from "@/lib/api";
import { extractIssueIdentifiers } from "@/modules/work/domain/rules";
import { verifyGitLabToken } from "@/modules/integrations/signatures";

export async function POST(request: NextRequest) {
  const id = requestId(request.headers);
  if (!verifyGitLabToken(request.headers.get("x-gitlab-token"), process.env.GITLAB_WEBHOOK_SECRET)) return apiError("FORBIDDEN", "Webhook signature is invalid.", 403, id);
  const payload = await request.json();
  const providerEventId = request.headers.get("x-gitlab-event-uuid") ?? request.headers.get("x-request-id") ?? crypto.randomUUID();
  const identifiers = extractIssueIdentifiers(JSON.stringify(payload));
  // A production queue adapter persists providerEventId uniquely before enqueueing this normalized job.
  return NextResponse.json({ accepted: true, providerEventId, identifiers }, { status: 202, headers: { "x-request-id": id } });
}
