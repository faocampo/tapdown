import { createHash } from "node:crypto";
import { Prisma } from "@/generated/prisma/client";
import { getPrisma } from "@/lib/db";
import { assertTeamAccess, effectiveTeamRole } from "@/lib/auth/authorization";
import type { TransitionActor } from "@/modules/kanban/domain/types";
import { bulkDemandTriageSchema, demandCreateSchema, demandTriageSchema, type BulkDemandTriageInput, type DemandCreateInput, type DemandTriageInput } from "./schemas";
import { findValidIdempotencyReplay, idempotencyRetentionUntil } from "@/lib/idempotency";
import { assertPreCommitmentState, selectAcceptanceState } from "../domain/acceptance";

const isPostgresMode = () => process.env.KANBAN_PERSISTENCE_MODE === "postgres";
const demandStatuses = ["new", "accepted", "duplicate", "declined", "snoozed", "deferred"] as const;
function notFound(message: string): never { throw Object.assign(new Error(message), { code: "NOT_FOUND" }); }
function forbidden(message: string): never { throw Object.assign(new Error(message), { code: "FORBIDDEN" }); }
function managerForTeam(actor: TransitionActor, teamId?: string) { if (actor.role === "admin") return; if (!teamId || effectiveTeamRole(actor, teamId) !== "manager") forbidden("A team manager or workspace administrator is required for triage."); }
function visibleWhere(actor: TransitionActor, teamId?: string) { if (actor.role === "admin") return { workspaceId: actor.workspaceId, teamId: teamId ?? undefined }; const scopedTeams = teamId ? [teamId] : actor.teamIds; return { workspaceId: actor.workspaceId, OR: [{ teamId: { in: scopedTeams } }, { teamId: null }] }; }

type AcceptanceDemand = {
  id: string;
  workspaceId: string;
  teamId: string | null;
  sourceId: string | null;
  issueId: string | null;
  projectId: string | null;
  title: string;
  description: string | null;
  classOfService: "standard" | "fixed_date" | "expedite" | "intangible";
  dueDate: Date | null;
  expectedValue: number | null;
  risk: number | null;
};

async function linkAcceptedDemand(
  tx: Prisma.TransactionClient,
  actor: TransitionActor,
  item: AcceptanceDemand,
  rank: number,
  targetIssueId: string | undefined,
  requestId: string,
) {
  if (!item.teamId) throw Object.assign(new Error("Assign demand to a team before accepting it."), { code: "VALIDATION_FAILED" });
  const team = await tx.team.findFirst({
    where: { id: item.teamId, workspaceId: actor.workspaceId, isArchived: false },
    include: { workflow: { include: { states: { orderBy: { position: "asc" } } } } },
  });
  if (!team?.workflowId || !team.workflow) throw Object.assign(new Error("The demand team has no workflow configured."), { code: "KANBAN_POLICY_INVALID" });
  const policy = await tx.kanbanPolicy.findFirst({
    where: { workflowId: team.workflowId, status: { in: ["observing", "enforced"] } },
    orderBy: { version: "desc" },
    select: { commitmentStateId: true },
  });
  const states = team.workflow.states.map((state) => ({ id: state.id, position: state.position, category: state.category }));
  const requestedIssueId = targetIssueId ?? item.issueId ?? undefined;
  if (requestedIssueId) {
    const issue = await tx.issue.findFirst({
      where: { id: requestedIssueId, workspaceId: actor.workspaceId, teamId: item.teamId, archivedAt: null },
      select: { id: true, identifier: true, stateId: true, committedAt: true },
    });
    if (!issue) forbidden("The target issue is not visible in this demand scope.");
    if (issue.committedAt) throw Object.assign(new Error("Accepted demand can only link to uncommitted work."), { code: "KANBAN_POLICY_INVALID" });
    assertPreCommitmentState(states, issue.stateId, policy?.commitmentStateId);
    await tx.issue.update({ where: { id: issue.id }, data: { replenishmentRank: rank } });
    return issue;
  }
  const initialState = selectAcceptanceState(states, policy?.commitmentStateId);
  const nextNumberRows = await tx.$queryRaw<Array<{ next_number: number }>>(Prisma.sql`select public.allocate_issue_number(${item.teamId}::uuid) as next_number`);
  const number = Number(nextNumberRows[0]?.next_number);
  if (!Number.isInteger(number) || number < 1) throw Object.assign(new Error("The team issue number could not be allocated."), { code: "INTERNAL_ERROR" });
  const issue = await tx.issue.create({
    data: {
      workspaceId: actor.workspaceId,
      teamId: item.teamId,
      projectId: item.projectId,
      stateId: initialState.id,
      creatorId: actor.userId,
      number,
      identifier: `${team.key}-${number}`,
      title: item.title,
      description: { text: item.description ?? "" },
      searchText: `${item.title} ${item.description ?? ""}`,
      priority: "none",
      dueDate: item.dueDate,
      classOfService: item.classOfService,
      replenishmentRank: rank,
      currentStateEnteredAt: new Date(),
    },
    select: { id: true, identifier: true, stateId: true, committedAt: true },
  });
  await tx.activity.create({
    data: {
      workspaceId: actor.workspaceId,
      issueId: issue.id,
      actorId: actor.userId,
      eventType: "issue.created_from_demand",
      newValue: { identifier: issue.identifier, demandId: item.id, sourceId: item.sourceId, expectedValue: item.expectedValue, risk: item.risk, replenishmentRank: rank },
      requestId,
    },
  });
  await tx.outboxEvent.create({
    data: {
      workspaceId: actor.workspaceId,
      eventType: "issue.created",
      aggregateType: "issue",
      aggregateId: issue.id,
      payload: { issueId: issue.id, identifier: issue.identifier, demandId: item.id },
      deduplicationKey: `demand-accepted-issue:${item.id}`,
    },
  });
  return issue;
}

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
  const prisma = getPrisma();
  const items = await prisma.demandItem.findMany({ where: { ...visibleWhere(actor, teamId), status: normalizedStatus as never }, orderBy: [{ rank: "asc" }, { createdAt: "asc" }], take: 200 });
  const issues = await prisma.issue.findMany({ where: { workspaceId: actor.workspaceId, id: { in: items.flatMap((item) => item.issueId ? [item.issueId] : []) }, archivedAt: null }, select: { id: true, identifier: true, stateId: true, committedAt: true } });
  const issueById = new Map(issues.map((issue) => [issue.id, issue]));
  return items.map((item) => ({ ...item, linkedIssue: item.issueId ? issueById.get(item.issueId) ?? null : null }));
}

export async function getDemand(actor: TransitionActor, id: string) {
  if (!isPostgresMode()) notFound("Demand item was not found.");
  const prisma = getPrisma(); const item = await prisma.demandItem.findFirst({ where: { id, ...visibleWhere(actor) } }); if (!item) notFound("Demand item was not found.");
  const [source, decisions, linkedIssue] = await Promise.all([
    item.sourceId ? prisma.demandSource.findFirst({ where: { id: item.sourceId, workspaceId: actor.workspaceId } }) : null,
    prisma.triageDecision.findMany({ where: { demandItemId: id, workspaceId: actor.workspaceId }, orderBy: { decidedAt: "asc" } }),
    item.issueId ? prisma.issue.findFirst({ where: { id: item.issueId, workspaceId: actor.workspaceId, archivedAt: null }, select: { id: true, identifier: true, stateId: true, committedAt: true } }) : null,
  ]);
  const actors = await prisma.user.findMany({ where: { id: { in: [...new Set(decisions.map((decision) => decision.actorId))] } }, select: { id: true, displayName: true, email: true } });
  const actorById = new Map(actors.map((user) => [user.id, user]));
  return { ...item, source, linkedIssue, decisions: decisions.map((decision) => ({ ...decision, actor: actorById.get(decision.actorId) ?? null })) };
}

export async function triageDemand(actor: TransitionActor, id: string, raw: DemandTriageInput, requestId: string, idempotencyKey?: string) {
  const input = demandTriageSchema.parse(raw); if (!isPostgresMode()) { managerForTeam(actor, undefined); return { id, status: input.decision, decision: input }; }
  const prisma = getPrisma(); return prisma.$transaction(async (tx) => {
    const locked = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`select id from demand_items where id = ${id}::uuid and workspace_id = ${actor.workspaceId}::uuid for update`);
    if (!locked.length) notFound("Demand item was not found.");
    const item = await tx.demandItem.findFirst({ where: { id, workspaceId: actor.workspaceId } }); if (!item) notFound("Demand item was not found."); managerForTeam(actor, item.teamId ?? undefined);
    const payloadHash = createHash("sha256").update(JSON.stringify({ id, input })).digest("hex");
    if (idempotencyKey) { const replay = await findValidIdempotencyReplay(tx, { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: idempotencyKey }); if (replay) { if (replay.payloadHash !== payloadHash) throw Object.assign(new Error("The idempotency key was already used with a different request."), { code: "CONFLICT" }); return JSON.parse(JSON.stringify(replay.response)); } }
    if (item.status !== "new") throw Object.assign(new Error("This demand item already has a triage decision."), { code: "CONFLICT" });
    if (input.canonicalId === id) throw Object.assign(new Error("A demand item cannot be its own canonical item."), { code: "VALIDATION_FAILED" });
    if (input.canonicalId) { const canonical = await tx.demandItem.findFirst({ where: { id: input.canonicalId, ...visibleWhere(actor, item.teamId ?? undefined) }, select: { id: true } }); if (!canonical) forbidden("The canonical demand is not visible in this demand scope."); }
    if (input.decision === "accepted") {
      if (!item.teamId) throw Object.assign(new Error("Assign demand to a team before accepting it."), { code: "VALIDATION_FAILED" });
      await tx.$queryRaw(Prisma.sql`select pg_advisory_xact_lock(hashtextextended(${`${actor.workspaceId}:${item.teamId}:demand-rank`}, 0))`);
    }
    const rank = input.decision === "accepted" ? ((await tx.demandItem.aggregate({ where: { workspaceId: actor.workspaceId, teamId: item.teamId, status: "accepted" }, _max: { rank: true } }))._max.rank ?? 0) + 1 : item.rank;
    const linkedIssue = input.decision === "accepted" ? await linkAcceptedDemand(tx, actor, item, rank ?? 1, input.targetIssueId, requestId) : null;
    if (input.targetIssueId && !linkedIssue) { const target = await tx.issue.findFirst({ where: { id: input.targetIssueId, workspaceId: actor.workspaceId, teamId: item.teamId ?? undefined }, select: { id: true } }); if (!target) forbidden("The target issue is not visible in the demand scope."); }
    const issueId = linkedIssue?.id ?? input.targetIssueId;
    const updated = await tx.demandItem.update({ where: { id }, data: { status: input.decision, canonicalDemandId: input.canonicalId, issueId, snoozeUntil: input.decision === "snoozed" ? new Date(input.snoozeUntil!) : null, rank } });
    const decision = await tx.triageDecision.create({ data: { workspaceId: actor.workspaceId, demandItemId: id, decision: input.decision, reason: input.reason, canonicalId: input.canonicalId, targetIssueId: issueId, snoozeUntil: input.decision === "snoozed" ? new Date(input.snoozeUntil!) : null, actorId: actor.userId } });
    const decisionContext = { demandId: id, decisionId: decision.id, reason: input.reason, canonicalId: input.canonicalId ?? null, snoozeUntil: input.snoozeUntil ?? null, sourceId: item.sourceId, issueId: issueId ?? null, issueIdentifier: linkedIssue?.identifier ?? null, replenishmentRank: rank };
    await tx.activity.create({ data: { workspaceId: actor.workspaceId, actorId: actor.userId, eventType: `demand.triage.${input.decision}`, newValue: decisionContext, requestId } });
    await tx.outboxEvent.create({ data: { workspaceId: actor.workspaceId, eventType: "demand.triaged", aggregateType: "demand_item", aggregateId: id, payload: decisionContext, deduplicationKey: `demand-triage:${decision.id}` } });
    const result = { item: updated, decision, linkedIssue };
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
