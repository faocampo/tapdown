import { createHash } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { apiError, requestId, withApiErrorBoundary } from "@/lib/api";
import { executeCanonicalAction } from "@/modules/actions/adapters";
import { resolveSlackActor, slackActionValueSchema } from "@/modules/integrations/webhook-runtime";
import { verifySlackSignature } from "@/modules/integrations/signatures";
import { getPrisma } from "@/lib/db";

type SlackActionPayload = { type?: string; team?: { id?: string }; user?: { id?: string }; actions?: Array<{ action_id?: string; value?: string }> };

function responseText(message: string) { return NextResponse.json({ response_type: "ephemeral", text: message }); }

export async function POST(request: NextRequest) {
  const id = requestId(request.headers);
  const body = await request.text();
  const valid = verifySlackSignature({ body, timestamp: request.headers.get("x-slack-request-timestamp"), signature: request.headers.get("x-slack-signature"), secret: process.env.SLACK_SIGNING_SECRET });
  if (!valid) return apiError("FORBIDDEN", "Webhook signature is invalid.", 403, id);
  if (body.length > 1_048_576) return apiError("VALIDATION_FAILED", "Webhook body exceeds the 1 MiB limit.", 413, id);
  const encoded = new URLSearchParams(body).get("payload");
  if (!encoded) return apiError("VALIDATION_FAILED", "Slack action payload is missing.", 422, id);
  let payload: SlackActionPayload;
  try { payload = JSON.parse(encoded) as SlackActionPayload; } catch { return apiError("VALIDATION_FAILED", "Slack action payload is not valid JSON.", 422, id); }
  if (payload.type !== "block_actions") return responseText("This Slack callback is not an actionable Curve transition.");
  const action = payload.actions?.find((candidate) => candidate.action_id === "curve_issue_transition");
  if (!action?.value || !payload.user?.id) return apiError("VALIDATION_FAILED", "A Curve transition action and Slack user are required.", 422, id);
  let value: unknown;
  try { value = JSON.parse(action.value); } catch { return apiError("VALIDATION_FAILED", "Curve action value is not valid JSON.", 422, id); }
  let input: ReturnType<typeof slackActionValueSchema.parse>;
  try { input = slackActionValueSchema.parse(value); } catch { return apiError("VALIDATION_FAILED", "Curve action value is invalid.", 422, id); }
  const workspaceId = process.env.SLACK_WEBHOOK_WORKSPACE_ID ?? "";
  if (!workspaceId) return apiError("CONFIGURATION_INVALID", "Slack action workspace routing is not configured.", 503, id);
  return withApiErrorBoundary(async () => {
    const actor = await resolveSlackActor(workspaceId, payload.user!.id!, payload.team?.id);
    const issue = await getPrisma().issue.findFirst({ where: { id: input.issueId, workspaceId }, select: { id: true, teamId: true, identifier: true } });
    if (!issue) return responseText("This issue is no longer available in Curve.");
    const actionKey = `slack-action:${createHash("sha256").update(body).digest("hex")}`;
    try {
      await executeCanonicalAction("issue.transition", input, { actor, resource: { workspaceId, teamId: issue.teamId, id: issue.id }, requestId: id, idempotencyKey: actionKey });
      return responseText(`${issue.identifier} was moved successfully.`);
    } catch (error) {
      const code = error && typeof error === "object" && "code" in error ? String(error.code) : "INTERNAL_ERROR";
      const message = error instanceof Error ? error.message : "Curve could not apply the transition.";
      return responseText(`Curve could not move ${issue.identifier}: ${code} — ${message}`);
    }
  }, id);
}
