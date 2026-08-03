import { createHash } from "node:crypto";
import { z } from "zod";
import { Prisma } from "@/generated/prisma/client";
import { getPrisma } from "@/lib/db";
import { findValidIdempotencyReplay, idempotencyRetentionUntil } from "@/lib/idempotency";
import { normalizedPayloadHash } from "@/lib/api";
import { recordSecurityEvent } from "@/lib/observability";
import type { TransitionActor } from "@/modules/kanban/domain/types";
import { stableImportKey } from "@/modules/work/domain/rules";

export const MAX_CLICKUP_RECORDS = 10_000;
const CHUNK_SIZE = 250;
const MAX_REPORTED_ERRORS = 1_000;
const MAX_JOB_ATTEMPTS = 8;

const recordSchema = z.object({
  externalId: z.string().trim().min(1).max(256),
  type: z.enum(["space", "list", "task", "subtask"]),
  name: z.string().trim().min(1).max(500),
  parentExternalId: z.string().trim().min(1).max(256).optional(),
  teamKey: z.string().trim().min(1).max(100).optional(),
  status: z.string().trim().min(1).max(100).optional(),
}).strict();

export const clickUpManifestSchema = z.object({
  records: z.array(recordSchema).min(1).max(MAX_CLICKUP_RECORDS),
}).strict();
export type ClickUpManifest = z.infer<typeof clickUpManifestSchema>;

type ImportError = { row: number; code: "DUPLICATE_SOURCE_ID" | "TEAM_REQUIRED"; message: string };
type ImportCheckpoint = {
  nextIndex: number;
  counts: Record<ClickUpManifest["records"][number]["type"], number>;
  errors: ImportError[];
  errorCount: number;
  seenKeys: string[];
};

function initialCheckpoint(): ImportCheckpoint {
  return { nextIndex: 0, counts: { space: 0, list: 0, task: 0, subtask: 0 }, errors: [], errorCount: 0, seenKeys: [] };
}

export function analyzeClickUpChunk(manifest: ClickUpManifest, checkpoint: ImportCheckpoint, chunkSize = CHUNK_SIZE): ImportCheckpoint {
  const seen = new Set(checkpoint.seenKeys);
  const next = {
    nextIndex: checkpoint.nextIndex,
    counts: { ...checkpoint.counts },
    errors: [...checkpoint.errors],
    errorCount: checkpoint.errorCount,
    seenKeys: [...checkpoint.seenKeys],
  };
  const end = Math.min(manifest.records.length, checkpoint.nextIndex + chunkSize);
  for (let index = checkpoint.nextIndex; index < end; index += 1) {
    const record = manifest.records[index]!;
    const key = stableImportKey("clickup", record.externalId);
    next.counts[record.type] += 1;
    if (seen.has(key)) {
      next.errorCount += 1;
      if (next.errors.length < MAX_REPORTED_ERRORS) next.errors.push({ row: index + 1, code: "DUPLICATE_SOURCE_ID", message: record.externalId });
    }
    seen.add(key);
    if (record.type !== "space" && !record.teamKey) {
      next.errorCount += 1;
      if (next.errors.length < MAX_REPORTED_ERRORS) next.errors.push({ row: index + 1, code: "TEAM_REQUIRED", message: "A target team key is required." });
    }
  }
  next.nextIndex = end;
  next.seenKeys = [...seen];
  return next;
}

function requireAdministrator(actor: TransitionActor) {
  if (actor.role !== "admin") throw Object.assign(new Error("A workspace administrator is required to import ClickUp data."), { code: "FORBIDDEN" });
}

function payloadHash(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

export async function queueClickUpDryRun(
  actor: TransitionActor,
  raw: unknown,
  requestId: string,
  commandKey: string,
) {
  requireAdministrator(actor);
  const manifest = clickUpManifestSchema.parse(raw);
  if (process.env.KANBAN_PERSISTENCE_MODE !== "postgres") {
    throw Object.assign(new Error("ClickUp import jobs require Postgres persistence."), { code: "CONFIGURATION_INVALID" });
  }
  const prisma = getPrisma();
  return prisma.$transaction(async (tx) => {
    const replay = await findValidIdempotencyReplay(tx, { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: commandKey });
    if (replay) return JSON.parse(JSON.stringify(replay.response));
    const inputHash = normalizedPayloadHash(manifest);
    const existing = await tx.importJob.findUnique({ where: { workspaceId_inputHash: { workspaceId: actor.workspaceId, inputHash } } });
    const job = existing ?? await tx.importJob.create({
      data: {
        workspaceId: actor.workspaceId,
        actorId: actor.userId,
        provider: "clickup",
        input: manifest as Prisma.InputJsonValue,
        inputHash,
        itemBudget: MAX_CLICKUP_RECORDS,
        expiresAt: new Date(Date.now() + 86_400_000),
      },
    });
    await tx.outboxEvent.upsert({
      where: { deduplicationKey: `import-job:${job.id}` },
      update: {},
      create: {
        workspaceId: actor.workspaceId,
        eventType: "import.clickup.dry-run",
        aggregateType: "import_job",
        aggregateId: job.id,
        payload: { importJobId: job.id, requestId, actorId: actor.userId },
        deduplicationKey: `import-job:${job.id}`,
      },
    });
    await tx.activity.create({
      data: {
        workspaceId: actor.workspaceId,
        actorId: actor.userId,
        eventType: "import.clickup.queued",
        newValue: { importJobId: job.id, records: manifest.records.length, persistsData: false },
        requestId,
      },
    });
    await tx.auditEvent.create({
      data: {
        workspaceId: actor.workspaceId,
        actorId: actor.userId,
        action: "import.clickup.queued",
        resourceType: "import_job",
        resourceId: job.id,
        requestId,
        metadata: { records: manifest.records.length, persistsData: false },
      },
    });
    const response = { id: job.id, status: job.status, records: manifest.records.length, persistsData: false };
    await tx.idempotencyKey.create({
      data: {
        workspaceId: actor.workspaceId,
        actorId: actor.userId,
        keyHash: commandKey,
        payloadHash: payloadHash(manifest),
        response: response as Prisma.InputJsonValue,
        expiresAt: idempotencyRetentionUntil(),
      },
    });
    return response;
  });
}

export async function getClickUpImportJob(actor: TransitionActor, id: string) {
  requireAdministrator(actor);
  const job = await getPrisma().importJob.findFirst({ where: { id, workspaceId: actor.workspaceId } });
  if (!job) throw Object.assign(new Error("The import job was not found."), { code: "NOT_FOUND" });
  return {
    id: job.id,
    provider: job.provider,
    status: job.status,
    result: job.result,
    errorCode: job.errorCode,
    errorMessage: job.errorMessage,
    processedItems: job.processedItems,
    itemBudget: job.itemBudget,
    checkpoint: job.checkpoint,
    cancelRequestedAt: job.cancelRequestedAt,
    createdAt: job.createdAt,
    startedAt: job.startedAt,
    completedAt: job.completedAt,
  };
}

export async function cancelClickUpImportJob(
  actor: TransitionActor,
  id: string,
  requestId: string,
  commandKey: string,
) {
  requireAdministrator(actor);
  const prisma = getPrisma();
  return prisma.$transaction(async (tx) => {
    const replay = await findValidIdempotencyReplay(tx, { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: commandKey });
    if (replay) return JSON.parse(JSON.stringify(replay.response));
    const job = await tx.importJob.findFirst({ where: { id, workspaceId: actor.workspaceId } });
    if (!job) throw Object.assign(new Error("The import job was not found."), { code: "NOT_FOUND" });
    const terminal = ["completed", "failed", "dead_letter", "cancelled"].includes(job.status);
    const updated = terminal ? job : await tx.importJob.update({
      where: { id },
      data: {
        cancelRequestedAt: new Date(),
        ...(job.status === "pending" ? { status: "cancelled", completedAt: new Date() } : {}),
      },
    });
    await tx.activity.create({
      data: {
        workspaceId: actor.workspaceId,
        actorId: actor.userId,
        eventType: "import.clickup.cancel_requested",
        newValue: { importJobId: id, previousStatus: job.status, status: updated.status },
        requestId,
      },
    });
    await tx.auditEvent.create({
      data: {
        workspaceId: actor.workspaceId,
        actorId: actor.userId,
        action: "import.clickup.cancel_requested",
        resourceType: "import_job",
        resourceId: id,
        requestId,
        metadata: { previousStatus: job.status, status: updated.status, cancellationRequested: !terminal },
      },
    });
    await tx.outboxEvent.upsert({
      where: { deduplicationKey: `import-job-cancel:${id}` },
      update: {},
      create: {
        workspaceId: actor.workspaceId,
        eventType: "import.job.cancel.requested",
        aggregateType: "import_job",
        aggregateId: id,
        payload: { importJobId: id, requestId, actorId: actor.userId },
        deduplicationKey: `import-job-cancel:${id}`,
      },
    });
    const response = { id, status: updated.status, cancellationRequested: !terminal };
    await tx.idempotencyKey.create({
      data: {
        workspaceId: actor.workspaceId,
        actorId: actor.userId,
        keyHash: commandKey,
        payloadHash: payloadHash({ id }),
        response: response as Prisma.InputJsonValue,
        expiresAt: idempotencyRetentionUntil(),
      },
    });
    return response;
  });
}

export async function runClickUpDryRunJob(id: string, workspaceId: string) {
  const prisma = getPrisma();
  const now = new Date();
  const staleBefore = new Date(now.getTime() - 5 * 60_000);
  const claimed = await prisma.importJob.updateMany({
    where: {
      id,
      workspaceId,
      attempts: { lt: MAX_JOB_ATTEMPTS },
      OR: [
        { status: "pending" },
        { status: "failed" },
        { status: "processing", heartbeatAt: { lt: staleBefore } },
      ],
    },
    data: { status: "processing", startedAt: now, heartbeatAt: now, attempts: { increment: 1 } },
  });
  if (!claimed.count) {
    const existing = await prisma.importJob.findFirst({ where: { id, workspaceId } });
    if (!existing) throw Object.assign(new Error("The import job was not found."), { code: "NOT_FOUND" });
    return { status: existing.status, errorCode: existing.errorCode };
  }
  let job = await prisma.importJob.findFirst({ where: { id, workspaceId } });
  if (!job) throw Object.assign(new Error("The import job was not found."), { code: "NOT_FOUND" });
  try {
    const manifest = clickUpManifestSchema.parse(job.input);
    if (manifest.records.length > job.itemBudget) {
      recordSecurityEvent("worker_budget_exceeded", { workspace_id: workspaceId, job_id: id, job_type: "clickup_import", budget: job.itemBudget, consumed: manifest.records.length });
      throw Object.assign(new Error("The ClickUp import exceeds its item budget."), { code: "RATE_LIMITED" });
    }
    let checkpoint = job.checkpoint ? job.checkpoint as unknown as ImportCheckpoint : initialCheckpoint();
    while (checkpoint.nextIndex < manifest.records.length) {
      job = await prisma.importJob.findFirst({ where: { id, workspaceId } });
      if (!job) throw Object.assign(new Error("The import job was not found."), { code: "NOT_FOUND" });
      if (job.cancelRequestedAt) {
        await prisma.importJob.update({ where: { id }, data: { status: "cancelled", completedAt: new Date(), heartbeatAt: new Date() } });
        recordSecurityEvent("worker_cancelled", { workspace_id: workspaceId, job_id: id, job_type: "clickup_import", consumed: checkpoint.nextIndex });
        return { status: "cancelled" as const };
      }
      checkpoint = analyzeClickUpChunk(manifest, checkpoint);
      await prisma.importJob.update({
        where: { id },
        data: {
          checkpoint: checkpoint as unknown as Prisma.InputJsonValue,
          processedItems: checkpoint.nextIndex,
          heartbeatAt: new Date(),
        },
      });
    }
    const result = {
      valid: checkpoint.errorCount === 0,
      persistsData: false,
      counts: checkpoint.counts,
      errors: checkpoint.errors,
      errorCount: checkpoint.errorCount,
      errorsTruncated: checkpoint.errorCount > checkpoint.errors.length,
    };
    await prisma.importJob.update({
      where: { id },
      data: {
        status: "completed",
        result: result as Prisma.InputJsonValue,
        processedItems: manifest.records.length,
        completedAt: new Date(),
        heartbeatAt: new Date(),
        errorCode: null,
        errorMessage: null,
      },
    });
    return { status: "completed" as const, result };
  } catch (error) {
    const code = error && typeof error === "object" && "code" in error && typeof error.code === "string" ? error.code : "INTERNAL_ERROR";
    const message = error instanceof Error ? error.message : "ClickUp import validation failed.";
    const status = (job?.attempts ?? MAX_JOB_ATTEMPTS) >= MAX_JOB_ATTEMPTS ? "dead_letter" : "failed";
    await prisma.importJob.update({
      where: { id },
      data: { status, errorCode: code, errorMessage: message.slice(0, 1_000), completedAt: new Date(), heartbeatAt: new Date() },
    });
    return { status, errorCode: code };
  }
}
