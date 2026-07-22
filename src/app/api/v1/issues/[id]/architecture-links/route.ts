import { NextRequest, NextResponse } from "next/server";
import { requestId, withApiErrorBoundary } from "@/lib/api";
import { resolveActor } from "@/lib/auth/actor";
import { linkIssueArchitecture } from "@/modules/architecture/application/runtime";
import { z } from "zod";
const linkSchema = z.object({ snapshotId: z.string().uuid(), componentKey: z.string().min(1).max(120), relation: z.enum(["changes", "depends_on", "risks", "owns", "validates"]) });
export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) { const id = requestId(request.headers); return withApiErrorBoundary(async () => { const actor = await resolveActor(); const params = await context.params; const data = await linkIssueArchitecture(actor, params.id, linkSchema.parse(await request.json()), id); return NextResponse.json({ data, requestId: id }, { status: 201, headers: { "x-request-id": id } }); }, id); }
