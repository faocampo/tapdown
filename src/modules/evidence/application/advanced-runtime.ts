import { createHash } from "node:crypto";
import { Prisma } from "@/generated/prisma/client";
import { getPrisma } from "@/lib/db";
import { assertManager, assertTeamAccess } from "@/lib/auth/authorization";
import { idempotencyKeyHash } from "@/lib/api";
import { executeAction } from "@/modules/actions/registry";
import type { TransitionActor } from "@/modules/kanban/domain/types";
import { uiAnnotationSchema, uiEvidenceReviewSchema, uiIssueDraftSchema, visualComparisonReviewSchema, visualComparisonSchema } from "./advanced-schemas";
const isPostgresMode = () => process.env.KANBAN_PERSISTENCE_MODE === "postgres";
function notFound(message: string): never { throw Object.assign(new Error(message), { code: "NOT_FOUND" }); }
export async function reviewUIEvidence(actor: TransitionActor, evidenceId: string, raw: unknown, requestId: string, idempotencyKey?: string) {
  const input = uiEvidenceReviewSchema.parse(raw);
  if (actor.role !== "admin" && actor.role !== "manager") throw Object.assign(new Error("A manager or administrator is required to review UI evidence."), { code: "FORBIDDEN" });
  if (!isPostgresMode()) return { id: evidenceId, redactionStatus: input.status, reviewReason: input.reason, reviewedBy: actor.userId };
  const prisma = getPrisma();
  return prisma.$transaction(async (tx) => {
    const payloadHash = createHash("sha256").update(JSON.stringify({ evidenceId, input })).digest("hex");
    if (idempotencyKey) {
      const replay = await tx.idempotencyKey.findUnique({ where: { workspaceId_actorId_keyHash: { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: idempotencyKey } } });
      if (replay) { if (replay.payloadHash !== payloadHash) throw Object.assign(new Error("The idempotency key was already used with a different request."), { code: "CONFLICT" }); return JSON.parse(JSON.stringify(replay.response)); }
    }
    const evidence = await tx.uIEvidence.findFirst({ where: { id: evidenceId, workspaceId: actor.workspaceId }, select: { id: true, issueId: true, metadata: true } });
    if (!evidence) notFound("UI evidence was not found.");
    if (evidence.issueId) {
      const issue = await tx.issue.findFirst({ where: { id: evidence.issueId, workspaceId: actor.workspaceId }, select: { teamId: true } });
      if (!issue) notFound("The linked issue was not found.");
      assertTeamAccess(actor, actor.workspaceId, issue.teamId);
      assertManager(actor, actor.workspaceId, issue.teamId);
    }
    const metadata = evidence.metadata && typeof evidence.metadata === "object" && !Array.isArray(evidence.metadata) ? evidence.metadata as Record<string, unknown> : {};
    const updated = await tx.uIEvidence.update({ where: { id: evidenceId }, data: { redactionStatus: input.status, metadata: { ...metadata, redactionReview: { status: input.status, reason: input.reason, reviewedBy: actor.userId, reviewedAt: new Date().toISOString() } } as Prisma.InputJsonValue } });
    await tx.activity.create({ data: { workspaceId: actor.workspaceId, issueId: evidence.issueId, actorId: actor.userId, eventType: "ui.evidence.redaction_reviewed", newValue: { evidenceId, status: input.status, reason: input.reason }, requestId } });
    if (idempotencyKey) await tx.idempotencyKey.create({ data: { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: idempotencyKey, payloadHash, response: JSON.parse(JSON.stringify(updated)) as Prisma.InputJsonValue, expiresAt: new Date(Date.now() + 86_400_000) } });
    return updated;
  });
}
export async function createUIAnnotation(actor: TransitionActor, evidenceId: string, raw: unknown, requestId: string, idempotencyKey?: string) {
  const input = uiAnnotationSchema.parse(raw);
  if (!isPostgresMode()) return { id: crypto.randomUUID(), evidenceId, ...input, createdBy: actor.userId };
  const prisma = getPrisma();
  return prisma.$transaction(async (tx) => {
    const payloadHash = createHash("sha256").update(JSON.stringify({ evidenceId, input })).digest("hex");
    if (idempotencyKey) {
      const replay = await tx.idempotencyKey.findUnique({ where: { workspaceId_actorId_keyHash: { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: idempotencyKey } } });
      if (replay) {
        if (replay.payloadHash !== payloadHash) throw Object.assign(new Error("The idempotency key was already used with a different request."), { code: "CONFLICT" });
        return JSON.parse(JSON.stringify(replay.response));
      }
    }
    const evidence = await tx.uIEvidence.findFirst({ where: { id: evidenceId, workspaceId: actor.workspaceId } });
    if (!evidence) notFound("UI evidence was not found.");
    if (actor.role !== "admin" && evidence.createdBy !== actor.userId) throw Object.assign(new Error("Only the evidence owner or administrator can annotate this evidence."), { code: "FORBIDDEN" });
    const annotation = await tx.uIAnnotation.create({ data: { workspaceId: actor.workspaceId, evidenceId, x: input.x, y: input.y, width: input.width, height: input.height, description: input.description, severity: input.severity, componentKey: input.componentKey, createdBy: actor.userId } });
    await tx.activity.create({ data: { workspaceId: actor.workspaceId, actorId: actor.userId, eventType: "ui.evidence.annotated", newValue: { evidenceId, annotationId: annotation.id }, requestId } });
    if (idempotencyKey) await tx.idempotencyKey.create({ data: { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: idempotencyKey, payloadHash, response: JSON.parse(JSON.stringify(annotation)) as Prisma.InputJsonValue, expiresAt: new Date(Date.now() + 86_400_000) } });
    return annotation;
  });
}
export async function listUIAnnotations(actor: TransitionActor, evidenceId: string) {
  if (!isPostgresMode()) return [];
  const prisma = getPrisma();
  const evidence = await prisma.uIEvidence.findFirst({ where: { id: evidenceId, workspaceId: actor.workspaceId }, select: { id: true, issueId: true, createdBy: true } });
  if (!evidence) notFound("UI evidence was not found.");
  if (actor.role !== "admin" && evidence.createdBy !== actor.userId) {
    if (!evidence.issueId) throw Object.assign(new Error("You do not have permission to read annotations for this evidence."), { code: "FORBIDDEN" });
    const issue = await prisma.issue.findFirst({ where: { id: evidence.issueId, workspaceId: actor.workspaceId, teamId: { in: actor.teamIds } }, select: { id: true } });
    if (!issue) throw Object.assign(new Error("You do not have permission to read annotations for this evidence."), { code: "FORBIDDEN" });
  }
  return prisma.uIAnnotation.findMany({ where: { workspaceId: actor.workspaceId, evidenceId }, orderBy: { createdAt: "asc" }, take: 100 });
}
export async function createVisualComparison(actor: TransitionActor, raw: unknown, requestId: string, idempotencyKey?: string) {
  const input = visualComparisonSchema.parse(raw);
  if (!isPostgresMode()) return { id: crypto.randomUUID(), ...input, outcome: input.pixelDifference <= input.thresholdPercent ? "passed" : "needs_review" };
  const prisma = getPrisma();
  return prisma.$transaction(async (tx) => {
    const payloadHash = createHash("sha256").update(JSON.stringify(input)).digest("hex");
    if (idempotencyKey) {
      const replay = await tx.idempotencyKey.findUnique({ where: { workspaceId_actorId_keyHash: { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: idempotencyKey } } });
      if (replay) {
        if (replay.payloadHash !== payloadHash) throw Object.assign(new Error("The idempotency key was already used with a different request."), { code: "CONFLICT" });
        return JSON.parse(JSON.stringify(replay.response));
      }
    }
    const evidence = await tx.uIEvidence.findMany({ where: { id: { in: [input.beforeEvidenceId, input.afterEvidenceId] }, workspaceId: actor.workspaceId }, select: { id: true, issueId: true, createdBy: true } });
    if (evidence.length !== 2) notFound("Both UI evidence records are required.");
    if (actor.role !== "admin") {
      const issueIds = evidence.flatMap((item) => item.issueId ? [item.issueId] : []);
      const visibleIssues = issueIds.length ? await tx.issue.findMany({ where: { id: { in: issueIds }, workspaceId: actor.workspaceId, teamId: { in: actor.teamIds } }, select: { id: true } }) : [];
      const visibleIssueIds = new Set(visibleIssues.map((issue) => issue.id));
      if (evidence.some((item) => item.createdBy !== actor.userId && (!item.issueId || !visibleIssueIds.has(item.issueId)))) throw Object.assign(new Error("You do not have permission to compare this evidence."), { code: "FORBIDDEN" });
    }
    const outcome = input.pixelDifference <= input.thresholdPercent && Object.keys(input.accessibilityDiff).length === 0 ? "passed" : "needs_review";
    const comparison = await tx.visualComparison.create({ data: { workspaceId: actor.workspaceId, beforeEvidenceId: input.beforeEvidenceId, afterEvidenceId: input.afterEvidenceId, diffUri: input.diffUri, pixelDifference: input.pixelDifference, thresholdPercent: input.thresholdPercent, accessibilityDiff: input.accessibilityDiff as Prisma.InputJsonValue, outcome } });
    await tx.activity.create({ data: { workspaceId: actor.workspaceId, actorId: actor.userId, eventType: "ui.visual_comparison.created", newValue: { comparisonId: comparison.id, outcome }, requestId } });
    if (idempotencyKey) await tx.idempotencyKey.create({ data: { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: idempotencyKey, payloadHash, response: JSON.parse(JSON.stringify(comparison)) as Prisma.InputJsonValue, expiresAt: new Date(Date.now() + 86_400_000) } });
    return comparison;
  });
}
export async function listVisualComparisons(actor: TransitionActor, evidenceId?: string) {
  if (!isPostgresMode()) return [];
  const prisma = getPrisma();
  const comparisons = await prisma.visualComparison.findMany({ where: { workspaceId: actor.workspaceId, ...(evidenceId ? { OR: [{ beforeEvidenceId: evidenceId }, { afterEvidenceId: evidenceId }] } : {}) }, orderBy: { createdAt: "desc" }, take: 100 });
  if (actor.role === "admin" || !comparisons.length) return comparisons;
  const evidenceIds = [...new Set(comparisons.flatMap((comparison) => [comparison.beforeEvidenceId, comparison.afterEvidenceId]))];
  const evidence = await prisma.uIEvidence.findMany({ where: { workspaceId: actor.workspaceId, id: { in: evidenceIds } }, select: { id: true, issueId: true, createdBy: true } });
  const issueIds = [...new Set(evidence.flatMap((item) => item.issueId ? [item.issueId] : []))];
  const visibleIssues = issueIds.length ? await prisma.issue.findMany({ where: { workspaceId: actor.workspaceId, id: { in: issueIds }, teamId: { in: actor.teamIds } }, select: { id: true } }) : [];
  const visibleIssueIds = new Set(visibleIssues.map((issue) => issue.id));
  const visibleEvidenceIds = new Set(evidence.filter((item) => item.createdBy === actor.userId || (item.issueId ? visibleIssueIds.has(item.issueId) : false)).map((item) => item.id));
  return comparisons.filter((comparison) => visibleEvidenceIds.has(comparison.beforeEvidenceId) && visibleEvidenceIds.has(comparison.afterEvidenceId));
}
export async function reviewVisualComparison(actor: TransitionActor, comparisonId: string, raw: unknown, requestId: string, idempotencyKey?: string) {
  if (actor.role !== "admin" && actor.role !== "manager") throw Object.assign(new Error("A manager or administrator is required."), { code: "FORBIDDEN" });
  const input = visualComparisonReviewSchema.parse(raw);
  if (!isPostgresMode()) return { id: comparisonId, outcome: input.outcome, reviewerId: actor.userId, reviewReason: input.reason, reviewedAt: new Date().toISOString() };
  const prisma = getPrisma();
  return prisma.$transaction(async (tx) => {
    const payloadHash = createHash("sha256").update(JSON.stringify({ comparisonId, input })).digest("hex");
    if (idempotencyKey) {
      const replay = await tx.idempotencyKey.findUnique({ where: { workspaceId_actorId_keyHash: { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: idempotencyKey } } });
      if (replay) { if (replay.payloadHash !== payloadHash) throw Object.assign(new Error("The idempotency key was already used with a different request."), { code: "CONFLICT" }); return JSON.parse(JSON.stringify(replay.response)); }
    }
    const comparison = await tx.visualComparison.findFirst({ where: { id: comparisonId, workspaceId: actor.workspaceId }, select: { id: true, beforeEvidenceId: true, afterEvidenceId: true } });
    if (!comparison) notFound("Visual comparison was not found.");
    const evidence = await tx.uIEvidence.findMany({ where: { id: { in: [comparison.beforeEvidenceId, comparison.afterEvidenceId] }, workspaceId: actor.workspaceId }, select: { id: true, issueId: true } });
    if (evidence.length !== 2) notFound("The comparison evidence is no longer available.");
    for (const item of evidence) if (item.issueId) { const issue = await tx.issue.findFirst({ where: { id: item.issueId, workspaceId: actor.workspaceId }, select: { teamId: true } }); if (!issue) notFound("The comparison issue was not found."); assertTeamAccess(actor, actor.workspaceId, issue.teamId); assertManager(actor, actor.workspaceId, issue.teamId, "review.manage"); }
    const updated = await tx.visualComparison.update({ where: { id: comparison.id }, data: { outcome: input.outcome, reviewerId: actor.userId, reviewedAt: new Date() } });
    await tx.activity.create({ data: { workspaceId: actor.workspaceId, actorId: actor.userId, eventType: "ui.visual_comparison.reviewed", newValue: { comparisonId, outcome: input.outcome, reason: input.reason }, requestId } });
    if (idempotencyKey) await tx.idempotencyKey.create({ data: { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: idempotencyKey, payloadHash, response: JSON.parse(JSON.stringify(updated)) as Prisma.InputJsonValue, expiresAt: new Date(Date.now() + 86_400_000) } });
    return updated;
  });
}
export async function createUIIssueDraft(actor: TransitionActor, evidenceId: string, raw: unknown, requestId: string, rawIdempotencyKey: string) { const input = uiIssueDraftSchema.parse(raw); assertTeamAccess(actor, actor.workspaceId, input.teamId, "issue.write"); const description = `${input.description}\n\nAcceptance criteria:\n${input.acceptanceCriteria.map((criterion) => `- ${criterion}`).join("\n")}`; if (!input.confirmed) return { requiresConfirmation: true, evidenceId, proposedIssue: { teamId: input.teamId, projectId: input.projectId, title: input.title, description, acceptanceCriteria: input.acceptanceCriteria } }; if (!isPostgresMode()) return { requiresConfirmation: false, evidenceId, issue: { id: crypto.randomUUID(), title: input.title, description, teamId: input.teamId } }; const evidence = await getPrisma().uIEvidence.findFirst({ where: { id: evidenceId, workspaceId: actor.workspaceId, redactionStatus: "approved" } }); if (!evidence) throw Object.assign(new Error("Redacted evidence approval is required before issue creation."), { code: "FORBIDDEN" }); return { requiresConfirmation: false, evidenceId, issue: await executeAction("issue.create", { teamId: input.teamId, projectId: input.projectId, title: input.title, description, priority: "medium", assigneeIds: [], labelIds: [] }, { actor, resource: { workspaceId: actor.workspaceId, teamId: input.teamId }, requestId, idempotencyKey: idempotencyKeyHash(rawIdempotencyKey) }) }; }
