import { createHash } from "node:crypto";
import { Prisma } from "@/generated/prisma/client";
import { getPrisma } from "@/lib/db";
import { assertTeamAccess, effectiveTeamRole } from "@/lib/auth/authorization";
import type { TransitionActor } from "@/modules/kanban/domain/types";
import { bulkDemandTriageSchema, demandCreateSchema, demandTriageSchema, type BulkDemandTriageInput, type DemandCreateInput, type DemandTriageInput } from "./schemas";
import { findValidIdempotencyReplay, idempotencyRetentionUntil } from "@/lib/idempotency";

const isPostgresMode = () => process.env.KANBAN_PERSISTENCE_MODE === "postgres";
const demandStatuses = ["new", "accepted", "duplicate", "declined", "snoozed", "deferred"] as const;
function notFound(message: string): never { throw Object.assign(new Error(message), { code: "NOT_FOUND" }); }
function forbidden(message: string): never { throw Object.assign(new Error(message), { code: "FORBIDDEN" }); }
function managerForTeam(actor: TransitionActor, teamId?: string) { if (actor.role === "admin") return; if (!teamId || effectiveTeamRole(actor, teamId) !== "manager") forbidden("A team manager or workspace administrator is required for triage."); }
function visibleWhere(actor: TransitionActor, teamId?: string) { if (actor.role === "admin") return { workspaceId: actor.workspaceId, teamId: teamId ?? undefined }; const scopedTeams = teamId ? [teamId] : actor.teamIds; return { workspaceId: actor.workspaceId, OR: [{ teamId: { in: scopedTeams } }, { teamId: null }] }; }

export async function createDemand(actor: TransitionActor, raw: DemandCreateInput, requestId: string, idempotencyKey?: string) {
  const input = demandCreateSchema.parse(raw); if (input.teamId) assertTeamAccess(actor, actor.workspaceId, input.teamId, "team.read");
  if (!isPostgresMode()) return { id: crypto.randomUUID(), workspaceId: actor.workspaceId, ...input, status: "new", createdBy: actor.userId, createdAt: new Date().toISOString() };
  const prisma = getPrisma(); return prisma.$transaction(async (tx) => {
    const payloadHash = createHash("sha256").update(JSON.stringify(input)).digest("hex");
    if (idempotencyKey) { const replay = await findValidIdempotencyReplay(tx, { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: idempotencyKey }); if (replay) { if (replay.payloadHash !== payloadHash) throw Object.assign(new Error("The idempotency key was already used with a different request."), { code: "CONFLICT" }); return JSON.parse(JSON.stringify(replay.response)); } }
    let sourceId: string | undefined;
    if (input.source) { const payloadHash = createHash("sha256").update(JSON.stringify(input.source.payload)).digest("hex"); const source = input.source.externalId ? await tx.demandSource.upsert({ where: { workspaceId_provider_externalId: { workspaceId: actor.workspaceId, provider: input.source.provider, externalId: input.source.externalId } }, update: { payload: input.source.payload as Prisma.InputJsonValue, payloadHash, sourceUrl: input.source.sourceUrl }, create: { workspaceId: actor.workspaceId, provider: input.source.provider, externalId: input.source.externalId, sourceUrl: input.source.sourceUrl, payload: input.source.payload as Prisma.InputJsonValue, payloadHash, createdBy: actor.userId } }) : await tx.demandSource.create({ data: { workspaceId: actor.workspaceId, provider: input.source.provider, sourceUrl: input.source.sourceUrl, payload: input.source.payload as Prisma.InputJsonValue, payloadHash, createdBy: actor.userId } }); sourceId = source.id; }
    if (input.ownerId) { const owner = await tx.membership.findFirst({ where: { workspaceId: actor.workspaceId, userId: input.ownerId, status: "active" }, select: { userId: true } }); if (!owner) forbidden("The demand owner is not an active workspace member."); }
    if (input.projectId) { const project = await tx.project.findFirst({ where: { id: input.projectId, workspaceId: actor.workspaceId, archivedAt: null, ...(input.teamId ? { teamId: input.teamId } : {}) }, select: { id: true, teamId: true } }); if (!project) forbidden("The demand project is not available in the selected workspace or team."); assertTeamAccess(actor, actor.workspaceId, project.teamId, "team.read"); }
    const item = await tx.demandItem.create({ data: { workspaceId: actor.workspaceId, teamId: input.teamId, sourceId, title: input.title, description: input.description, classOfService: input.classOfService, expectedValue: input.expectedValue, risk: input.risk, dueDate: input.dueDate ? new Date(input.dueDate) : undefined, ownerId: input.ownerId, projectId: input.projectId, metadata: input.metadata as Prisma.InputJsonValue, createdBy: actor.userId } });
    await tx.activity.create({ data: { workspaceId: actor.workspaceId, actorId: actor.userId, eventType: "demand.created", newValue: { demandId: item.id, sourceId }, requestId } });
    await tx.outboxEvent.create({ data: { workspaceId: actor.workspaceId, eventType: "demand.created", aggregateType: "demand_item", aggregateId: item.id, payload: { demandId: item.id }, deduplicationKey: `demand-created:${item.id}` } });
    if (idempotencyKey) await tx.idempotencyKey.create({ data: { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: idempotencyKey, payloadHash, response: JSON.parse(JSON.stringify(item)) as Prisma.InputJsonValue, expiresAt: idempotencyRetentionUntil() } });
    return item;
  });
}

export async function listDemand(actor: TransitionActor, teamId?: string, status?: string) {
  if (!isPostgresMode()) return [];
  if (teamId) assertTeamAccess(actor, actor.workspaceId, teamId, "team.read");
  const normalizedStatus = status && demandStatuses.includes(status as (typeof demandStatuses)[number]) ? status : undefined;
  return getPrisma().demandItem.findMany({ where: { ...visibleWhere(actor, teamId), status: normalizedStatus as never }, orderBy: [{ rank: "asc" }, { createdAt: "asc" }], take: 200 });
}

export async function getDemand(actor: TransitionActor, id: string) {
  if (!isPostgresMode()) notFound("Demand item was not found.");
  const prisma = getPrisma(); const item = await prisma.demandItem.findFirst({ where: { id, ...visibleWhere(actor) } }); if (!item) notFound("Demand item was not found.");
  const [source, decisions] = await Promise.all([item.sourceId ? prisma.demandSource.findFirst({ where: { id: item.sourceId, workspaceId: actor.workspaceId } }) : null, prisma.triageDecision.findMany({ where: { demandItemId: id, workspaceId: actor.workspaceId }, orderBy: { decidedAt: "asc" } })]); return { ...item, source, decisions };
}

export async function triageDemand(actor: TransitionActor, id: string, raw: DemandTriageInput, requestId: string, idempotencyKey?: string) {
  const input = demandTriageSchema.parse(raw); if (!isPostgresMode()) { managerForTeam(actor, undefined); return { id, status: input.decision, decision: input }; }
  const prisma = getPrisma(); return prisma.$transaction(async (tx) => {
    const item = await tx.demandItem.findFirst({ where: { id, workspaceId: actor.workspaceId } }); if (!item) notFound("Demand item was not found."); managerForTeam(actor, item.teamId ?? undefined);
    const payloadHash = createHash("sha256").update(JSON.stringify({ id, input })).digest("hex");
    if (idempotencyKey) { const replay = await findValidIdempotencyReplay(tx, { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: idempotencyKey }); if (replay) { if (replay.payloadHash !== payloadHash) throw Object.assign(new Error("The idempotency key was already used with a different request."), { code: "CONFLICT" }); return JSON.parse(JSON.stringify(replay.response)); } }
    if (input.canonicalId === id) throw Object.assign(new Error("A demand item cannot be its own canonical item."), { code: "VALIDATION_FAILED" });
    if (input.canonicalId) { const canonical = await tx.demandItem.findFirst({ where: { id: input.canonicalId, ...visibleWhere(actor, item.teamId ?? undefined) }, select: { id: true } }); if (!canonical) forbidden("The canonical demand is not visible in this demand scope."); }
    if (input.targetIssueId) { const target = await tx.issue.findFirst({ where: { id: input.targetIssueId, workspaceId: actor.workspaceId, teamId: item.teamId ?? undefined }, select: { id: true } }); if (!target) forbidden("The target issue is not visible in the demand scope."); }
    const rank = input.decision === "accepted" ? ((await tx.demandItem.aggregate({ where: { workspaceId: actor.workspaceId, teamId: item.teamId, status: "accepted" }, _max: { rank: true } }))._max.rank ?? 0) + 1 : item.rank;
    const updated = await tx.demandItem.update({ where: { id }, data: { status: input.decision, canonicalDemandId: input.canonicalId, issueId: input.targetIssueId, snoozeUntil: input.decision === "snoozed" ? new Date(input.snoozeUntil!) : null, rank } });
    const decision = await tx.triageDecision.create({ data: { workspaceId: actor.workspaceId, demandItemId: id, decision: input.decision, reason: input.reason, canonicalId: input.canonicalId, targetIssueId: input.targetIssueId, snoozeUntil: input.decision === "snoozed" ? new Date(input.snoozeUntil!) : null, actorId: actor.userId } });
    const decisionContext = { demandId: id, decisionId: decision.id, reason: input.reason, canonicalId: input.canonicalId ?? null, snoozeUntil: input.snoozeUntil ?? null };
    await tx.activity.create({ data: { workspaceId: actor.workspaceId, actorId: actor.userId, eventType: `demand.triage.${input.decision}`, newValue: decisionContext, requestId } });
    await tx.outboxEvent.create({ data: { workspaceId: actor.workspaceId, eventType: "demand.triaged", aggregateType: "demand_item", aggregateId: id, payload: decisionContext, deduplicationKey: `demand-triage:${decision.id}` } });
    const result = { item: updated, decision };
    if (idempotencyKey) await tx.idempotencyKey.create({ data: { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: idempotencyKey, payloadHash, response: JSON.parse(JSON.stringify(result)) as Prisma.InputJsonValue, expiresAt: idempotencyRetentionUntil() } });
    return result;
  });
}

export async function bulkTriageDemand(actor: TransitionActor, raw: BulkDemandTriageInput, requestId: string, idempotencyKey?: string) {
  const input = bulkDemandTriageSchema.parse(raw);
  const uniqueIds = [...new Set(input.demandIds)];
  const results = await Promise.all(uniqueIds.map((id) => triageDemand(actor, id, { decision: input.decision, reason: input.reason, snoozeUntil: input.snoozeUntil }, requestId, idempotencyKey ? `${idempotencyKey}:${id}` : undefined)));
  return { items: results, count: results.length };
}
