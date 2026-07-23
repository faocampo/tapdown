import { createHash } from "node:crypto";
import { Prisma } from "@/generated/prisma/client";
import { getPrisma } from "@/lib/db";
import { assertTeamAccess } from "@/lib/auth/authorization";
import type { TransitionActor } from "@/modules/kanban/domain/types";
import { uiEvidenceSchema, type UIEvidenceInput } from "./schemas";
import { findValidIdempotencyReplay, idempotencyRetentionUntil } from "@/lib/idempotency";
const isPostgresMode = () => process.env.KANBAN_PERSISTENCE_MODE === "postgres";
const isUuid = (value: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
export async function createUIEvidence(actor: TransitionActor, raw: UIEvidenceInput, requestId: string, idempotencyKey?: string) {
  const input = uiEvidenceSchema.parse(raw);
  if (!isPostgresMode()) return { id: crypto.randomUUID(), workspaceId: actor.workspaceId, ...input, redactionStatus: "pending", createdBy: actor.userId };
  if (input.issueId && !isUuid(input.issueId)) throw Object.assign(new Error("Persistent UI evidence requires a UUID issue identifier."), { code: "VALIDATION_FAILED" });
  const prisma = getPrisma();
  return prisma.$transaction(async (tx) => {
    const payloadHash = createHash("sha256").update(JSON.stringify(input)).digest("hex");
    if (idempotencyKey) {
      const replay = await findValidIdempotencyReplay(tx, { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: idempotencyKey });
      if (replay) {
        if (replay.payloadHash !== payloadHash) throw Object.assign(new Error("The idempotency key was already used with a different request."), { code: "CONFLICT" });
        return JSON.parse(JSON.stringify(replay.response));
      }
    }
    if (input.issueId) {
      const issue = await tx.issue.findFirst({ where: { id: input.issueId, workspaceId: actor.workspaceId }, select: { teamId: true } });
      if (!issue) throw Object.assign(new Error("Issue was not found."), { code: "NOT_FOUND" });
      assertTeamAccess(actor, actor.workspaceId, issue.teamId, "issue.write");
    }
    const row = await tx.uIEvidence.create({ data: { workspaceId: actor.workspaceId, issueId: input.issueId, route: input.route, viewport: input.viewport as Prisma.InputJsonValue, browser: input.browser, environment: input.environment, commitRevision: input.commitRevision, featureFlags: input.featureFlags as Prisma.InputJsonValue, actorRole: input.actorRole, screenshotUri: input.screenshotUri, accessibilityUri: input.accessibilityUri, traceUri: input.traceUri, scenarioKey: input.scenarioKey, testRunId: input.testRunId, consoleErrors: input.consoleErrors as Prisma.InputJsonValue, networkFailures: input.networkFailures as Prisma.InputJsonValue, accessibilitySnapshot: input.accessibilitySnapshot as Prisma.InputJsonValue, sensitiveDataClass: input.sensitiveDataClass, metadata: input.metadata as Prisma.InputJsonValue, createdBy: actor.userId } });
    await tx.activity.create({ data: { workspaceId: actor.workspaceId, issueId: input.issueId, actorId: actor.userId, eventType: "ui.evidence.created", newValue: { evidenceId: row.id, redactionStatus: row.redactionStatus }, requestId } });
    if (idempotencyKey) await tx.idempotencyKey.create({ data: { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: idempotencyKey, payloadHash, response: JSON.parse(JSON.stringify(row)) as Prisma.InputJsonValue, expiresAt: idempotencyRetentionUntil() } });
    return row;
  });
}
export async function listUIEvidence(actor: TransitionActor, issueId?: string) {
  if (!isPostgresMode()) return [];
  const prisma = getPrisma();
  if (actor.role === "admin") return prisma.uIEvidence.findMany({ where: { workspaceId: actor.workspaceId, issueId }, orderBy: { createdAt: "desc" }, take: 100 });
  const visibleIssues = await prisma.issue.findMany({ where: { workspaceId: actor.workspaceId, teamId: { in: actor.teamIds } }, select: { id: true } });
  const visibleIssueIds = visibleIssues.map((issue) => issue.id);
  return prisma.uIEvidence.findMany({ where: { workspaceId: actor.workspaceId, issueId, OR: [{ createdBy: actor.userId }, { issueId: { in: visibleIssueIds } }] }, orderBy: { createdAt: "desc" }, take: 100 });
}
