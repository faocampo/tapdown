import { NextRequest, NextResponse } from "next/server";
import { apiError, requestId } from "@/lib/api";
import { verifySlackSignature } from "@/modules/integrations/signatures";

export async function POST(request: NextRequest) {
  const id = requestId(request.headers); const body = await request.text();
  const valid = verifySlackSignature({ body, timestamp: request.headers.get("x-slack-request-timestamp"), signature: request.headers.get("x-slack-signature"), secret: process.env.SLACK_SIGNING_SECRET });
  if (!valid) return apiError("FORBIDDEN", "Webhook signature is invalid.", 403, id);
  const payload = JSON.parse(body) as { type?: string; challenge?: string };
  if (payload.type === "url_verification") return NextResponse.json({ challenge: payload.challenge });
  return NextResponse.json({ accepted: true }, { status: 202, headers: { "x-request-id": id } });
}
