import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { apiError, readRequestBody, requestId, withApiErrorBoundary } from "@/lib/api";
import { resolveActor } from "@/lib/auth/actor";
import { stableImportKey } from "@/modules/work/domain/rules";

const MAX_CLICKUP_BODY_BYTES = 4 * 1024 * 1024;
const MAX_CLICKUP_RECORDS = 10_000;
const manifestSchema = z.object({ records: z.array(z.object({ externalId: z.string().min(1), type: z.enum(["space", "list", "task", "subtask"]), name: z.string().min(1), parentExternalId: z.string().optional(), teamKey: z.string().optional(), status: z.string().optional() })).max(MAX_CLICKUP_RECORDS) });

export async function POST(request: NextRequest) {
  const id = requestId(request.headers);
  return withApiErrorBoundary(async () => {
    await resolveActor();
    const manifest = manifestSchema.parse(JSON.parse(await readRequestBody(request, MAX_CLICKUP_BODY_BYTES))); const seen = new Set<string>(); const errors: Array<{ row: number; code: string; message: string }> = [];
    manifest.records.forEach((record, index) => { const key = stableImportKey("clickup", record.externalId); if (seen.has(key)) errors.push({ row: index + 1, code: "DUPLICATE_SOURCE_ID", message: record.externalId }); seen.add(key); if (["list", "task", "subtask"].includes(record.type) && !record.teamKey) errors.push({ row: index + 1, code: "TEAM_REQUIRED", message: "A target team key is required." }); });
    const counts = Object.fromEntries(["space", "list", "task", "subtask"].map((type) => [type, manifest.records.filter((record) => record.type === type).length]));
    if (!manifest.records.length) return apiError("VALIDATION_FAILED", "The import manifest is empty.", 422, id);
    return NextResponse.json({ data: { valid: errors.length === 0, persistsData: false, counts, errors }, requestId: id }, { headers: { "x-request-id": id } });
  }, id);
}
