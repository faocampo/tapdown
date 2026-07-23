import { getPrisma } from "@/lib/db";
import { Prisma } from "@/generated/prisma/client";
import { bucketDate, calculateFlowMetrics, consolidateCumulativeFlow, consolidateDailyMetrics, flowMetricDatasetVersion, type DailyMetricRow } from "../domain/metrics";
import { rebuildDailyMetrics } from "../domain/daily-rebuild";
import { buildFlowIntervals } from "../domain/flow-intervals";
import { capacitySnapshotFromProjection, evaluateSle, evaluateTransitionFromProjection, KanbanError, recommendWipLimit, validatePolicy } from "../domain/policy";
import type { CapacityProjection } from "../domain/policy";
import type { ClassOfService, FlowIssue, FlowMetricSource, KanbanPolicy, TransitionActor, TransitionCommand } from "../domain/types";
import { recordSecurityEvent, withTransactionRetry } from "@/lib/observability";
import { notificationPreferenceSchema } from "../application/schemas";
import { flowMetricDelta } from "../domain/transition-delta";
import type { ForecastInput, KanbanPolicyInput } from "../application/schemas";
import { rankReplenishment } from "../domain/replenishment";
import { deterministicForecast, deterministicForecastWithBudget, estimateForecastOperations, ForecastCancelledError, type ForecastCheckpoint, MAX_FORECAST_OPERATIONS } from "../domain/forecast";
import { createHash } from "node:crypto";
import { assertManager, assertTeamAccess, effectiveTeamRole } from "@/lib/auth/authorization";
import { findValidIdempotencyReplay, idempotencyRetentionUntil } from "@/lib/idempotency";
import { normalizedPayloadHash } from "@/lib/api";

type DbClient = ReturnType<typeof getPrisma> | Prisma.TransactionClient;

async function recordPrivilegedCommand(
  tx: Prisma.TransactionClient,
  input: {
    actor: TransitionActor;
    requestId: string;
    commandKey: string;
    action: string;
    resourceType: string;
    resourceId: string;
    payload: unknown;
    response: unknown;
    issueId?: string;
    activity?: Record<string, unknown>;
  },
) {
  const response = JSON.parse(JSON.stringify(input.response)) as Prisma.InputJsonValue;
  const metadata = JSON.parse(JSON.stringify(input.activity ?? {})) as Prisma.InputJsonValue;
  await tx.activity.create({
    data: {
      workspaceId: input.actor.workspaceId,
      issueId: input.issueId,
      actorId: input.actor.userId,
      eventType: input.action,
      newValue: metadata,
      requestId: input.requestId,
    },
  });
  await tx.auditEvent.create({
    data: {
      workspaceId: input.actor.workspaceId,
      actorId: input.actor.userId,
      action: input.action,
      resourceType: input.resourceType,
      resourceId: input.resourceId,
      requestId: input.requestId,
      metadata,
    },
  });
  await tx.outboxEvent.create({
    data: {
      workspaceId: input.actor.workspaceId,
      eventType: "command.audit.recorded",
      aggregateType: input.resourceType,
      aggregateId: input.resourceId,
      payload: { action: input.action, resourceType: input.resourceType, resourceId: input.resourceId, requestId: input.requestId, actorId: input.actor.userId },
      deduplicationKey: `command-audit:${input.requestId}`,
    },
  });
  await tx.idempotencyKey.create({
    data: {
      workspaceId: input.actor.workspaceId,
      actorId: input.actor.userId,
      keyHash: input.commandKey,
      payloadHash: normalizedPayloadHash(input.payload),
      response,
      expiresAt: idempotencyRetentionUntil(),
    },
  });
}

/**
 * Validate user references before persisting a cross-object Kanban record.
 * Foreign keys on these denormalized actor fields cannot encode workspace
 * membership, so the check must happen against the same transaction/client
 * that performs the write.
 */
type WorkspaceMembershipReader = { membership: { findMany: (...args: never[]) => PromiseLike<Array<{ userId: string }>> } };

export async function assertActiveWorkspaceMembers(client: WorkspaceMembershipReader, workspaceId: string, userIds: Array<string | undefined>, label: string) {
  const uniqueIds = [...new Set(userIds.filter((id): id is string => Boolean(id)))];
  if (!uniqueIds.length) return;
  const memberships = await client.membership.findMany({
    where: { workspaceId, userId: { in: uniqueIds }, status: "active" },
    select: { userId: true },
  } as never);
  const found = new Set(memberships.map((membership) => membership.userId));
  if (found.size !== uniqueIds.length) throw new KanbanError("FORBIDDEN", `${label} must be an active member of this workspace.`);
}

async function loadCapacityProjection(client: DbClient, workspaceId: string, teamId: string): Promise<CapacityProjection[]> {
  const rows = await client.$queryRaw<Array<{ effectiveStateId: string; classOfService: string; count: number | bigint }>>(Prisma.sql`
    select coalesce(i.blocked_from_state_id, i.state_id)::text as "effectiveStateId",
           i.class_of_service as "classOfService",
           count(*)::int as "count"
    from issues i
    where i.workspace_id = ${workspaceId}::uuid
      and i.team_id = ${teamId}::uuid
      and i.archived_at is null
      and i.committed_at is not null
      and i.delivered_at is null
    group by coalesce(i.blocked_from_state_id, i.state_id), i.class_of_service
  `);
  return rows.map((row) => ({ effectiveStateId: row.effectiveStateId, classOfService: row.classOfService as ClassOfService, count: Number(row.count) }));
}

function toIso(value: Date | null | undefined) { return value?.toISOString(); }

const policyInclude = {
  workflow: { include: { states: { orderBy: { position: "asc" as const } } } }, statePolicies: true,
  limits: { include: { states: true } }, sles: true, classPolicies: true,
} satisfies Prisma.KanbanPolicyInclude;

const MAX_BOARD_ISSUES = 10_000;
const MAX_METRIC_FLOW_RUNS = 50_000;

const metricRunInclude = {
  issue: {
    select: {
      id: true,
      workspaceId: true,
      teamId: true,
      stateId: true,
      identifier: true,
      title: true,
      classOfService: true,
      dueDate: true,
      version: true,
      archivedAt: true,
      currentStateEnteredAt: true,
      committedAt: true,
      deliveredAt: true,
      activeFlowRunId: true,
      blockedFromStateId: true,
      createdAt: true,
      updatedAt: true,
      team: { select: { workflowId: true } },
      blocks: {
        select: { id: true, startedAt: true, resolvedAt: true },
        orderBy: [{ startedAt: "asc" as const }, { id: "asc" as const }],
      },
    },
  },
  policy: {
    select: {
      statePolicies: {
        select: { stateId: true, flowKind: true },
        orderBy: { stateId: "asc" as const },
      },
    },
  },
  transitions: {
    select: { id: true, fromStateId: true, toStateId: true, occurredAt: true, dataQuality: true },
    orderBy: [{ occurredAt: "asc" as const }, { id: "asc" as const }],
  },
} satisfies Prisma.IssueFlowRunInclude;

type MetricRunRow = Prisma.IssueFlowRunGetPayload<{ include: typeof metricRunInclude }>;

type PolicyRow = Prisma.KanbanPolicyGetPayload<{ include: typeof policyInclude }>;

function mapPolicy(row: PolicyRow | null): KanbanPolicy | null {
  if (!row?.commitmentStateId || !row.deliveryStateId) return null;
  const mapped = {
    id: row.id, workspaceId: row.workspaceId, workflowId: row.workflowId, version: row.version, status: row.status,
    unitOfValueName: row.unitOfValueName, unitOfValueDescription: row.unitOfValueDescription ?? "", workingAgreement: row.workingAgreement,
    commitmentStateId: row.commitmentStateId, deliveryStateId: row.deliveryStateId,
    states: row.workflow.states.map((state) => ({ ...state, category: state.category })),
    statePolicies: row.statePolicies.map((state) => ({ stateId: state.stateId, flowKind: state.flowKind, entryPolicy: state.entryPolicy, exitPolicy: state.exitPolicy, pullPolicy: state.pullPolicy, blockingPolicy: state.blockingPolicy, completionPolicy: state.completionPolicy })),
    limits: row.limits.map((limit) => ({ id: limit.id, name: limit.name, scope: limit.scope, stateIds: limit.states.map((state) => state.stateId), maxItems: limit.maxItems, classOfService: limit.classOfService ?? undefined, allowOverride: limit.allowOverride })),
    serviceLevels: row.sles.map((sle) => ({ id: sle.id, probability: sle.targetProbability, targetSeconds: sle.targetSeconds, classOfService: sle.classOfService ?? undefined })),
    classPolicies: row.classPolicies.map((policy) => ({ key: policy.key, name: policy.name, color: policy.color, description: policy.description, enabled: policy.isEnabled, managerOnly: policy.managerOnly, requiresDueDate: policy.requiresDueDate, inactivityThresholdSeconds: policy.inactivityThresholdSeconds ?? undefined })),
    createdAt: row.createdAt.toISOString(), effectiveAt: toIso(row.effectiveAt),
  } satisfies KanbanPolicy;
  if (mapped.status === "enforced" && process.env.KANBAN_WIP_ENFORCEMENT_ENABLED === "false") mapped.status = "observing";
  return mapped;
}

async function loadPolicy(client: DbClient, workflowId: string) {
  const row = await client.kanbanPolicy.findFirst({
    where: { workflowId, status: { in: ["observing", "enforced"] } }, orderBy: { version: "desc" },
    include: policyInclude,
  });
  return mapPolicy(row);
}

async function authorizeWorkflowManager(client: DbClient, workflowId: string, actor: TransitionActor) {
  const teams = await client.team.findMany({ where: { workflowId, workspaceId: actor.workspaceId, isArchived: false }, select: { id: true } });
  if (!teams.length) throw new KanbanError("KANBAN_POLICY_INVALID", "The workflow is not assigned to an active team.");
  const authorizedTeam = teams.find((team) => {
    try { assertManager(actor, actor.workspaceId, team.id); return true; } catch { return false; }
  });
  if (!authorizedTeam) throw new KanbanError("FORBIDDEN", "A manager assigned to this workflow or a workspace administrator is required.");
  return authorizedTeam.id;
}

async function authorizeScopedManager(client: DbClient, actor: TransitionActor, teamId: string | null | undefined, workflowId: string | null | undefined, action: "review.manage" | "experiment.manage" = "review.manage") {
  const teams = teamId
    ? await client.team.findMany({ where: { id: teamId, workspaceId: actor.workspaceId, isArchived: false }, select: { id: true, workflowId: true } })
      : workflowId
      ? await client.team.findMany({ where: { workflowId, workspaceId: actor.workspaceId, isArchived: false }, select: { id: true, workflowId: true } })
      : [];
  if ((teamId || workflowId) && !teams.length) throw new KanbanError("KANBAN_POLICY_INVALID", "The requested team or workflow scope is not available.");
  if (teamId && workflowId && teams.every((team) => team.workflowId !== workflowId)) throw new KanbanError("KANBAN_POLICY_INVALID", "The team and workflow scopes do not match.");
  if (actor.role === "admin") return;
  const authorized = teams.find((team) => effectiveTeamRole(actor, team.id) === "manager");
  if (!authorized) throw new KanbanError("FORBIDDEN", "A manager assigned to the scoped team or a workspace administrator is required.");
  try { assertManager(actor, actor.workspaceId, authorized.id, action); } catch { throw new KanbanError("FORBIDDEN", "A manager assigned to the scoped team or a workspace administrator is required."); }
}

function mapIssue(row: {
  id: string; workspaceId: string; teamId: string; stateId: string; identifier: string; title: string; classOfService: string; dueDate: Date | null;
  version: number; archivedAt: Date | null; currentStateEnteredAt: Date | null; committedAt: Date | null; deliveredAt: Date | null; activeFlowRunId: string | null; blockedFromStateId: string | null;
} & { team?: { workflowId: string | null } }): FlowIssue {
  return {
    id: row.id, workspaceId: row.workspaceId, teamId: row.teamId, workflowId: row.team?.workflowId ?? "", identifier: row.identifier, title: row.title,
    stateId: row.stateId, blockedFromStateId: row.blockedFromStateId ?? undefined, classOfService: row.classOfService as ClassOfService,
    dueDate: row.dueDate?.toISOString().slice(0, 10), version: row.version, archivedAt: toIso(row.archivedAt),
    currentStateEnteredAt: (row.currentStateEnteredAt ?? new Date()).toISOString(), committedAt: toIso(row.committedAt), deliveredAt: toIso(row.deliveredAt), activeFlowRunId: row.activeFlowRunId ?? undefined, dataQuality: row.committedAt ? "exact" : "unavailable",
  };
}

export class PostgresKanbanRepository {
  async findIssueByIdentifier(identifier: string, actor: TransitionActor) {
    const row = await getPrisma().issue.findFirst({ where: { identifier, workspaceId: actor.workspaceId }, include: { team: { select: { workflowId: true } } } });
    return row ? mapIssue(row) : null;
  }
  async getPolicy(workflowId: string, actor: TransitionActor) {
    const prisma = getPrisma();
    const team = await prisma.team.findFirst({ where: { workflowId, workspaceId: actor.workspaceId, isArchived: false }, select: { id: true } });
    if (!team || (actor.role !== "admin" && !actor.teamIds.includes(team.id))) return null;
    const policy = await loadPolicy(prisma, workflowId);
    return policy?.workspaceId === actor.workspaceId ? policy : null;
  }

  async createPolicy(workflowId: string, input: KanbanPolicyInput, actor: TransitionActor, requestId: string, commandKey: string) {
    const prisma = getPrisma();
    return prisma.$transaction(async (tx) => {
      const replay = await findValidIdempotencyReplay(tx, { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: commandKey });
      if (replay) return JSON.parse(JSON.stringify(replay.response)) as KanbanPolicy;
      const workflow = await tx.workflow.findFirst({ where: { id: workflowId, workspaceId: actor.workspaceId }, include: { states: { orderBy: { position: "asc" } } } });
      if (!workflow) throw new KanbanError("KANBAN_POLICY_INVALID", "Workflow was not found.");
      await authorizeWorkflowManager(tx, workflowId, actor);
      await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${workflowId}, 2))`);
      const aggregate = await tx.kanbanPolicy.aggregate({ where: { workflowId }, _max: { version: true } });
      const policy = validatePolicy({ ...input, id: crypto.randomUUID(), workspaceId: actor.workspaceId, workflowId, version: (aggregate._max.version ?? 0) + 1, status: "draft", states: workflow.states, createdAt: new Date().toISOString() });
      const row = await tx.kanbanPolicy.create({
        data: {
          id: policy.id, workspaceId: policy.workspaceId, workflowId, version: policy.version, status: "draft", unitOfValueName: policy.unitOfValueName,
          unitOfValueDescription: policy.unitOfValueDescription, commitmentStateId: policy.commitmentStateId, deliveryStateId: policy.deliveryStateId,
          workingAgreement: policy.workingAgreement, createdBy: actor.userId,
          statePolicies: { create: policy.statePolicies.map((state) => ({ workspaceId: actor.workspaceId, stateId: state.stateId, flowKind: state.flowKind, entryPolicy: state.entryPolicy, exitPolicy: state.exitPolicy, pullPolicy: state.pullPolicy, blockingPolicy: state.blockingPolicy, completionPolicy: state.completionPolicy })) },
          limits: { create: policy.limits.map((limit) => ({ id: limit.id, workspaceId: actor.workspaceId, name: limit.name, maxItems: limit.maxItems, scope: limit.scope, classOfService: limit.classOfService, allowOverride: limit.allowOverride, states: { create: limit.stateIds.map((stateId) => ({ workspaceId: actor.workspaceId, stateId })) } })) },
          sles: { create: policy.serviceLevels.map((sle) => ({ id: sle.id, workspaceId: actor.workspaceId, classOfService: sle.classOfService, targetProbability: sle.probability, targetSeconds: sle.targetSeconds })) },
          classPolicies: { create: policy.classPolicies.map((classPolicy) => ({ workspaceId: actor.workspaceId, key: classPolicy.key, name: classPolicy.name, color: classPolicy.color, description: classPolicy.description, isEnabled: classPolicy.enabled, managerOnly: classPolicy.managerOnly, requiresDueDate: classPolicy.key === "fixed_date" })) },
        }, include: policyInclude,
      });
      const response = mapPolicy(row)!;
      await recordPrivilegedCommand(tx, { actor, requestId, commandKey, action: "kanban.policy.created", resourceType: "kanban_policy", resourceId: row.id, payload: input, response, activity: { policyId: row.id, version: row.version, workflowId } });
      return response;
    });
  }

  async updatePolicy(policyId: string, input: Partial<KanbanPolicyInput>, actor: TransitionActor, requestId: string, commandKey: string) {
    return getPrisma().$transaction(async (tx) => {
      const replay = await findValidIdempotencyReplay(tx, { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: commandKey });
      if (replay) return JSON.parse(JSON.stringify(replay.response)) as KanbanPolicy;
      const row = await tx.kanbanPolicy.findFirst({ where: { id: policyId, workspaceId: actor.workspaceId }, include: policyInclude });
      const current = mapPolicy(row);
      if (!row || !current || row.status !== "draft") throw new KanbanError("KANBAN_POLICY_INVALID", "Only a draft policy can be edited.");
      await authorizeWorkflowManager(tx, row.workflowId, actor);
      const policy = validatePolicy({ ...current, ...input });
      await tx.kanbanStatePolicy.deleteMany({ where: { policyId } }); await tx.kanbanWipLimit.deleteMany({ where: { policyId } }); await tx.kanbanSle.deleteMany({ where: { policyId } }); await tx.kanbanClassPolicy.deleteMany({ where: { policyId } });
      const updated = await tx.kanbanPolicy.update({ where: { id: policyId }, data: {
        unitOfValueName: policy.unitOfValueName, unitOfValueDescription: policy.unitOfValueDescription, commitmentStateId: policy.commitmentStateId, deliveryStateId: policy.deliveryStateId, workingAgreement: policy.workingAgreement,
        statePolicies: { create: policy.statePolicies.map((state) => ({ workspaceId: actor.workspaceId, stateId: state.stateId, flowKind: state.flowKind, entryPolicy: state.entryPolicy, exitPolicy: state.exitPolicy, pullPolicy: state.pullPolicy, blockingPolicy: state.blockingPolicy, completionPolicy: state.completionPolicy })) },
        limits: { create: policy.limits.map((limit) => ({ id: limit.id, workspaceId: actor.workspaceId, name: limit.name, maxItems: limit.maxItems, scope: limit.scope, classOfService: limit.classOfService, allowOverride: limit.allowOverride, states: { create: limit.stateIds.map((stateId) => ({ workspaceId: actor.workspaceId, stateId })) } })) },
        sles: { create: policy.serviceLevels.map((sle) => ({ id: sle.id, workspaceId: actor.workspaceId, classOfService: sle.classOfService, targetProbability: sle.probability, targetSeconds: sle.targetSeconds })) },
        classPolicies: { create: policy.classPolicies.map((classPolicy) => ({ workspaceId: actor.workspaceId, key: classPolicy.key, name: classPolicy.name, color: classPolicy.color, description: classPolicy.description, isEnabled: classPolicy.enabled, managerOnly: classPolicy.managerOnly, requiresDueDate: classPolicy.key === "fixed_date" })) },
      }, include: policyInclude });
      const response = mapPolicy(updated)!;
      await recordPrivilegedCommand(tx, { actor, requestId, commandKey, action: "kanban.policy.updated", resourceType: "kanban_policy", resourceId: policyId, payload: input, response, activity: { policyId, version: updated.version } });
      return response;
    });
  }

  async publishPolicy(policyId: string, actor: TransitionActor, requestId: string, commandKey: string) {
    return getPrisma().$transaction(async (tx) => {
      const replay = await findValidIdempotencyReplay(tx, { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: commandKey });
      if (replay) return JSON.parse(JSON.stringify(replay.response)) as KanbanPolicy;
      const row = await tx.kanbanPolicy.findFirst({ where: { id: policyId, workspaceId: actor.workspaceId }, include: policyInclude }); const policy = mapPolicy(row); if (!row || !policy || row.status !== "draft") throw new KanbanError("KANBAN_POLICY_INVALID", "A valid draft policy is required."); validatePolicy(policy);
      await authorizeWorkflowManager(tx, row.workflowId, actor);
      await tx.kanbanPolicy.updateMany({ where: { workflowId: row.workflowId, status: { in: ["observing", "enforced"] } }, data: { status: "retired" } });
      const updated = await tx.kanbanPolicy.update({ where: { id: policyId }, data: { status: "observing", publishedBy: actor.userId, publishedAt: new Date(), effectiveAt: new Date() }, include: policyInclude });
      const response = mapPolicy(updated)!;
      await recordPrivilegedCommand(tx, { actor, requestId, commandKey, action: "kanban.policy.published", resourceType: "kanban_policy", resourceId: policyId, payload: { policyId }, response, activity: { policyId, version: row.version } });
      return response;
    });
  }

  async activateEnforcement(policyId: string, actor: TransitionActor, requestId: string, commandKey: string) {
    if (process.env.KANBAN_WIP_ENFORCEMENT_ENABLED === "false") throw new KanbanError("KANBAN_POLICY_INVALID", "WIP enforcement activation is disabled for this deployment.");
    return getPrisma().$transaction(async (tx) => {
      const replay = await findValidIdempotencyReplay(tx, { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: commandKey });
      if (replay) return JSON.parse(JSON.stringify(replay.response)) as KanbanPolicy;
      const row = await tx.kanbanPolicy.findFirst({ where: { id: policyId, workspaceId: actor.workspaceId, status: "observing" }, include: policyInclude }); const policy = mapPolicy(row); if (!row || !policy) throw new KanbanError("KANBAN_POLICY_INVALID", "An observing policy is required."); await authorizeWorkflowManager(tx, row.workflowId, actor); validatePolicy(policy);
      const updated = await tx.kanbanPolicy.update({ where: { id: policyId }, data: { status: "enforced" }, include: policyInclude });
      await tx.outboxEvent.upsert({ where: { deduplicationKey: `forecast-invalidate:policy:${policyId}` }, update: {}, create: { workspaceId: actor.workspaceId, eventType: "kanban.forecast.invalidate", aggregateType: "workflow", aggregateId: row.workflowId, payload: { workflowId: row.workflowId, policyId, policyVersion: row.version }, deduplicationKey: `forecast-invalidate:policy:${policyId}` } });
      const response = mapPolicy(updated)!;
      await recordPrivilegedCommand(tx, { actor, requestId, commandKey, action: "kanban.policy.enforced", resourceType: "kanban_policy", resourceId: policyId, payload: { policyId }, response, activity: { policyId, version: row.version } });
      return response;
    });
  }

  async getBoard(teamId: string, actor: TransitionActor, query?: { stateIds: string[]; laneLimit: number }) {
    const prisma = getPrisma();
    const team = await prisma.team.findFirst({ where: { id: teamId, workspaceId: actor.workspaceId } });
    if (!team?.workflowId) throw new KanbanError("KANBAN_POLICY_NOT_ACTIVE", "The team has no workflow configured.");
    assertTeamAccess(actor, actor.workspaceId, teamId);
    const policy = await loadPolicy(prisma, team.workflowId);
    if (!policy) throw new KanbanError("KANBAN_POLICY_NOT_ACTIVE", "The workflow has no active Kanban policy.");
    const requestedStateIds = query?.stateIds.length ? query.stateIds : policy.states.map((state) => state.id);
    if (requestedStateIds.some((stateId) => !policy.states.some((state) => state.id === stateId))) throw new KanbanError("KANBAN_POLICY_INVALID", "A requested board lane is not part of this workflow.");
    const laneLimit = query?.laneLimit ?? MAX_BOARD_ISSUES;
    const boardWhere = { teamId, archivedAt: null, stateId: { in: requestedStateIds } } as const;
    if (!query) { const issueCount = await prisma.issue.count({ where: boardWhere }); if (issueCount > MAX_BOARD_ISSUES) throw new KanbanError("RATE_LIMITED", "This board exceeds the query budget. Narrow the team or archive completed work before loading it.", { issueCount, maximum: MAX_BOARD_ISSUES }); }
    const rows = (await Promise.all(requestedStateIds.map((stateId) => prisma.issue.findMany({ where: { ...boardWhere, stateId }, take: laneLimit + 1, include: { team: { select: { workflowId: true } } }, orderBy: { currentStateEnteredAt: "asc" } })))).flat();
    const issues = rows.map(mapIssue);
    const capacity = capacitySnapshotFromProjection(policy, await loadCapacityProjection(prisma, actor.workspaceId, teamId));
    const [transitions, dailyWip] = await Promise.all([prisma.workflowTransition.findMany({ where: { workflowId: team.workflowId } }), prisma.kanbanMetricDaily.findMany({ where: { teamId, workflowId: team.workflowId, reportingDate: { gte: new Date(Date.now() - 90 * 86_400_000) } }, select: { endOfDayWip: true } })]);
    const columns = policy.states.filter((state) => requestedStateIds.includes(state.id)).map((state) => { const lane = issues.filter((issue) => issue.stateId === state.id); return { state, items: lane.slice(0, laneLimit).map((issue) => { const sle = evaluateSle(policy, issue); const latestResponsibleStart = issue.classOfService === "fixed_date" && issue.dueDate && sle.targetSeconds ? new Date(new Date(issue.dueDate).getTime() - sle.targetSeconds * 1000).toISOString() : undefined; return { ...issue, allowedStateIds: transitions.filter((transition) => transition.fromStateId === issue.stateId).map((transition) => transition.toStateId), sle, latestResponsibleStart, fixedDateRisk: Boolean(latestResponsibleStart && new Date() >= new Date(latestResponsibleStart)) }; }), lane: { itemLimit: laneLimit, complete: lane.length <= laneLimit } }; });
    const defaultSle = policy.serviceLevels.find((sle) => !sle.classOfService)!;
    return { policy: { id: policy.id, version: policy.version, status: policy.status, commitmentStateId: policy.commitmentStateId, deliveryStateId: policy.deliveryStateId, sle: defaultSle }, limits: capacity.limits.map((limit) => ({ ...limit, recommendedMaxItems: recommendWipLimit(limit.currentItems, dailyWip.map((metric) => metric.endOfDayWip)) })), columns, oldestItemSeconds: Math.max(0, ...columns.flatMap((column) => column.items.map((issue) => issue.sle.ageSeconds ?? 0))), generatedAt: new Date().toISOString() };
  }

  async getMetrics(teamId: string, actor: TransitionActor, classOfService?: ClassOfService, range?: { from: Date; to: Date }, projectId?: string, workflowId?: string) {
    const prisma = getPrisma();
    const team = await prisma.team.findFirst({ where: { id: teamId, workspaceId: actor.workspaceId }, select: { id: true, workflowId: true, workspace: { select: { timezone: true } } } });
    if (!team) throw new KanbanError("FORBIDDEN", "You do not have access to this team.");
    if (!team.workflowId) throw new KanbanError("KANBAN_POLICY_NOT_ACTIVE", "The team has no workflow configured.");
    if (workflowId && workflowId !== team.workflowId) throw new KanbanError("FORBIDDEN", "The requested workflow is not assigned to this team.");
    assertTeamAccess(actor, actor.workspaceId, teamId);
    const to = range?.to ?? new Date();
    const dailyFrom = range?.from ?? new Date(to.getTime() - 90 * 86_400_000);
    const issueScope = { archivedAt: null, ...(projectId ? { projectId } : {}) };
    const baseRunWhere = { workspaceId: actor.workspaceId, teamId, workflowId: team.workflowId, classOfService, issue: issueScope } satisfies Prisma.IssueFlowRunWhereInput;
    const runWhere = {
      ...baseRunWhere,
      OR: [
        { deliveredAt: { gte: dailyFrom, lte: to } },
        { cancelledAt: { gte: dailyFrom, lte: to } },
      ],
    } satisfies Prisma.IssueFlowRunWhereInput;
    const activeRunWhere = {
      ...baseRunWhere,
      committedAt: { lte: to },
      OR: [
        { deliveredAt: null, cancelledAt: null },
        { deliveredAt: { gt: to } },
        { cancelledAt: { gt: to } },
      ],
    } satisfies Prisma.IssueFlowRunWhereInput;
    const [runCount, activeRunCount] = await Promise.all([
      prisma.issueFlowRun.count({ where: runWhere }),
      prisma.issueFlowRun.count({ where: activeRunWhere }),
    ]);
    if (runCount + activeRunCount > MAX_METRIC_FLOW_RUNS) {
      throw new KanbanError("RATE_LIMITED", "The selected metric interval exceeds the query budget. Narrow the date range or team filter.", {
        runCount: runCount + activeRunCount,
        maximum: MAX_METRIC_FLOW_RUNS,
      });
    }
    const [runs, activeRuns] = await Promise.all([
      prisma.issueFlowRun.findMany({ where: runWhere, include: metricRunInclude, take: MAX_METRIC_FLOW_RUNS, orderBy: [{ committedAt: "asc" }, { id: "asc" }] }),
      prisma.issueFlowRun.findMany({ where: activeRunWhere, include: metricRunInclude, take: MAX_METRIC_FLOW_RUNS, orderBy: [{ committedAt: "asc" }, { id: "asc" }] }),
    ]);
    const persistedDailyRows = projectId ? [] : await prisma.kanbanMetricDaily.findMany({
      where: { teamId, workflowId: team.workflowId, classOfService, reportingDate: { gte: dailyFrom, ...(range?.to ? { lte: range.to } : {}) } },
      select: { teamId: true, workflowId: true, reportingDate: true, stateId: true, classOfService: true, endOfDayWip: true, arrivals: true, commitments: true, deliveries: true, cancellations: true, blockedItems: true, accumulatedBlockedSeconds: true, dataQuality: true, lastObservedAt: true },
      orderBy: [{ reportingDate: "asc" }, { stateId: "asc" }, { classOfService: "asc" }, { lastObservedAt: "asc" }],
    });

    const summaryFor = (run: MetricRunRow, observedAt = to) => buildFlowIntervals({
      committedAt: run.committedAt,
      deliveredAt: run.deliveredAt,
      cancelledAt: run.cancelledAt,
      initialStateId: run.transitions[0]?.fromStateId ?? run.transitions[0]?.toStateId,
      stateKinds: Object.fromEntries(run.policy.statePolicies.map((state) => [state.stateId, state.flowKind])),
      transitions: run.transitions,
      blocks: run.issue.blocks,
      dataQuality: run.dataQuality,
    }, observedAt);
    const samples = runs.map((run) => {
      const summary = summaryFor(run);
      return {
        issueId: run.issueId,
        teamId: run.teamId,
        workflowId: run.workflowId,
        classOfService: run.classOfService,
        committedAt: run.committedAt.toISOString(),
        deliveredAt: toIso(run.deliveredAt),
        cancelledAt: toIso(run.cancelledAt),
        blockedSeconds: summary.blockedSeconds,
        activeSeconds: summary.activeTouchSeconds,
        dataQuality: run.dataQuality,
      };
    });
    const activeIssues = activeRuns.map((run) => ({
      ...mapIssue(run.issue),
      committedAt: run.committedAt.toISOString(),
      deliveredAt: undefined,
      activeFlowRunId: run.id,
      dataQuality: run.dataQuality,
    }));
    const metrics = calculateFlowMetrics(samples, activeIssues, to);
    let dailyRows: DailyMetricRow[] = persistedDailyRows;
    let projectDailyRuns: MetricRunRow[] = [];
    let projectArrivals: Array<{
      id: string;
      workspaceId: string;
      teamId: string;
      stateId: string;
      classOfService: ClassOfService;
      createdAt: Date;
      stateTransitions: Array<{ fromStateId: string }>;
    }> = [];
    if (projectId) {
      const projectRunWhere = {
        ...baseRunWhere,
        committedAt: { lte: to },
        OR: [
          { deliveredAt: null, cancelledAt: null },
          { deliveredAt: { gte: dailyFrom } },
          { cancelledAt: { gte: dailyFrom } },
        ],
      } satisfies Prisma.IssueFlowRunWhereInput;
      [projectDailyRuns, projectArrivals] = await Promise.all([
        prisma.issueFlowRun.findMany({ where: projectRunWhere, include: metricRunInclude, take: MAX_METRIC_FLOW_RUNS, orderBy: [{ committedAt: "asc" }, { id: "asc" }] }),
        prisma.issue.findMany({
          where: { workspaceId: actor.workspaceId, teamId, projectId, archivedAt: null, classOfService, createdAt: { gte: dailyFrom, lte: to } },
          select: { id: true, workspaceId: true, teamId: true, stateId: true, classOfService: true, createdAt: true, stateTransitions: { select: { fromStateId: true }, orderBy: { occurredAt: "asc" }, take: 1 } },
          orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        }),
      ]);
      const rebuilt = rebuildDailyMetrics({
        timezone: team.workspace.timezone || "UTC",
        from: dailyFrom,
        to,
        runs: projectDailyRuns.map((run) => ({
          workspaceId: run.workspaceId,
          teamId: run.teamId,
          workflowId: run.workflowId,
          classOfService: run.classOfService,
          committedAt: run.committedAt,
          deliveredAt: run.deliveredAt,
          cancelledAt: run.cancelledAt,
          dataQuality: run.dataQuality,
          initialStateId: run.transitions[0]?.fromStateId ?? run.transitions[0]?.toStateId,
          stateKinds: Object.fromEntries(run.policy.statePolicies.map((state) => [state.stateId, state.flowKind])),
          transitions: run.transitions,
          blocks: run.issue.blocks,
        })),
        arrivals: projectArrivals.map((issue) => ({
          workspaceId: issue.workspaceId,
          teamId: issue.teamId,
          workflowId: team.workflowId!,
          stateId: issue.stateTransitions[0]?.fromStateId ?? issue.stateId,
          classOfService: issue.classOfService,
          occurredAt: issue.createdAt,
          dataQuality: "exact",
        })),
      });
      dailyRows = rebuilt.map((row) => ({ ...row, lastObservedAt: to }));
    }
    metrics.daily = consolidateDailyMetrics(dailyRows);
    metrics.cumulativeFlow = consolidateCumulativeFlow(dailyRows);

    const canonicalRun = (run: MetricRunRow) => ({
      id: run.id,
      issueId: run.issueId,
      policyId: run.policyId,
      sequence: run.sequence,
      committedAt: run.committedAt,
      deliveredAt: run.deliveredAt,
      cancelledAt: run.cancelledAt,
      classOfService: run.classOfService,
      dataQuality: run.dataQuality,
      createdAt: run.createdAt,
      statePolicies: run.policy.statePolicies,
      transitions: run.transitions,
      blocks: run.issue.blocks,
    });
    const sourceRuns = [...new Map(
      [...(projectId ? projectDailyRuns : runs), ...activeRuns].map((run) => [run.id, run]),
    ).values()];
    const sourceEvidence = {
      workspaceId: actor.workspaceId,
      teamId,
      workflowId: team.workflowId,
      projectId: projectId ?? null,
      classOfService: classOfService ?? null,
      runs: sourceRuns.map(canonicalRun),
      arrivals: projectArrivals.map((issue) => ({ id: issue.id, stateId: issue.stateTransitions[0]?.fromStateId ?? issue.stateId, classOfService: issue.classOfService, createdAt: issue.createdAt })),
      daily: dailyRows.map((row) => ({
        reportingDate: bucketDate(row.reportingDate, "UTC"),
        teamId: row.teamId ?? teamId,
        workflowId: row.workflowId ?? team.workflowId,
        stateId: row.stateId ?? null,
        classOfService: row.classOfService ?? null,
        endOfDayWip: row.endOfDayWip,
        arrivals: row.arrivals,
        commitments: row.commitments,
        deliveries: row.deliveries,
        cancellations: row.cancellations,
        blockedItems: row.blockedItems,
        accumulatedBlockedSeconds: row.accumulatedBlockedSeconds,
        dataQuality: row.dataQuality ?? "exact",
      })),
    };
    const watermarkDates = [
      ...sourceRuns.flatMap((run) => [run.createdAt, run.committedAt, run.deliveredAt, run.cancelledAt, ...run.transitions.map((transition) => transition.occurredAt), ...run.issue.blocks.flatMap((block) => [block.startedAt, block.resolvedAt])]),
      ...projectArrivals.map((issue) => issue.createdAt),
      ...persistedDailyRows.map((row) => row.lastObservedAt),
    ].filter((value): value is Date => value instanceof Date);
    const source: FlowMetricSource = {
      datasetVersion: flowMetricDatasetVersion(sourceEvidence),
      sourceWatermark: watermarkDates.length ? new Date(Math.max(...watermarkDates.map((value) => value.getTime()))).toISOString() : null,
      exclusions: {
        estimatedHistory: sourceRuns.filter((run) => run.dataQuality === "estimated").length,
        unavailableHistory: sourceRuns.filter((run) => run.dataQuality === "unavailable").length,
        cancelledRuns: sourceRuns.filter((run) => Boolean(run.cancelledAt)).length,
        cycleTimePolicy: "Cycle-time percentiles include exact delivered flow runs and exclude estimated, unavailable, and cancelled history.",
        forecastPolicy: "Forecasts include exact delivered flow runs and exclude estimated, unavailable, cancelled, and incomplete history.",
      },
    };
    return { metrics, source };
  }

  async pullNext(teamId: string, actor: TransitionActor, expectedVersion: number | undefined, requestId: string, commandKey: string) {
    const prisma = getPrisma(); const team = await prisma.team.findFirst({ where: { id: teamId, workspaceId: actor.workspaceId } });
    if (!team?.workflowId) throw new KanbanError("KANBAN_POLICY_NOT_ACTIVE", "The team has no active workflow.");
    assertTeamAccess(actor, actor.workspaceId, teamId, "issue.transition");
    const replay = await prisma.$transaction((tx) => findValidIdempotencyReplay(tx, { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: commandKey }));
    if (replay) return JSON.parse(JSON.stringify(replay.response));
    const policy = await this.getPolicy(team.workflowId, actor); if (!policy) throw new KanbanError("KANBAN_POLICY_NOT_ACTIVE", "The workflow has no active Kanban policy.");
    const commitment = policy.states.find((state) => state.id === policy.commitmentStateId)!;
    const rows = await prisma.issue.findMany({ where: { teamId, archivedAt: null }, include: { team: { select: { workflowId: true } } }, orderBy: [{ replenishmentRank: "asc" }, { currentStateEnteredAt: "asc" }, { id: "asc" }] });
    const candidates = rankReplenishment(rows.map((row, index) => ({ issue: mapIssue(row), replenishmentRank: row.replenishmentRank ?? index + 1 })).filter(({ issue }) => {
      const state = policy.states.find((candidate) => candidate.id === issue.stateId);
      return Boolean(state && state.position < commitment.position && (issue.classOfService !== "fixed_date" || issue.dueDate) && (issue.classOfService !== "expedite" || actor.role !== "member"));
    }).map(({ issue, replenishmentRank }) => ({ ...issue, replenishmentRank, dependencyReady: true })));
    const candidate = candidates[0]; if (!candidate) return null;
    if (expectedVersion !== undefined && expectedVersion !== candidate.version) throw new KanbanError("FLOW_VERSION_CONFLICT", "The next replenishment candidate changed after this request was prepared.", { expectedVersion, currentVersion: candidate.version });
    return this.transition({ issueId: candidate.id, toStateId: policy.commitmentStateId, expectedVersion: candidate.version, reason: "Pulled from replenishment queue.", replenishment: { rank: candidate.replenishmentRank } }, actor, requestId, commandKey);
  }

  async listCadences(actor: TransitionActor) { const prisma = getPrisma(); return prisma.kanbanCadenceDefinition.findMany({ where: actor.role === "admin" ? { workspaceId: actor.workspaceId } : { workspaceId: actor.workspaceId, OR: [{ teamId: null }, { teamId: { in: actor.teamIds } }] }, orderBy: { nextReviewAt: "asc" } }); }
  async createCadence(input: Record<string, unknown>, actor: TransitionActor, requestId: string, commandKey: string) {
    return getPrisma().$transaction(async (tx) => {
      const replay = await findValidIdempotencyReplay(tx, { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: commandKey });
      if (replay) return JSON.parse(JSON.stringify(replay.response));
      const teamId = input.teamId as string | undefined; const workflowId = input.workflowId as string | undefined;
      await authorizeScopedManager(tx, actor, teamId, workflowId, "review.manage");
      const team = teamId ? await tx.team.findFirst({ where: { id: teamId, workspaceId: actor.workspaceId, isArchived: false }, select: { id: true, workflowId: true } }) : null;
      if (teamId && !team) throw new KanbanError("FORBIDDEN", "The cadence team is not available in this workspace.");
      if (team && workflowId && team.workflowId !== workflowId) throw new KanbanError("KANBAN_POLICY_INVALID", "The cadence team and workflow do not match.");
      const participants = Array.isArray(input.participants) ? input.participants.filter((id): id is string => typeof id === "string") : [];
      await assertActiveWorkspaceMembers(tx, actor.workspaceId, [input.facilitatorId as string | undefined, ...participants], "Cadence participants");
      const row = await tx.kanbanCadenceDefinition.create({ data: { workspaceId: actor.workspaceId, teamId, workflowId, type: input.type as never, name: input.title as string, frequency: input.frequency as string, nextReviewAt: new Date(input.nextReviewAt as string), requiredMetrics: input.requiredMetrics as Prisma.InputJsonValue, savedFilters: {}, defaultAgenda: input.agenda as Prisma.InputJsonValue, facilitatorId: input.facilitatorId as string, participantIds: input.participants as Prisma.InputJsonValue, slackChannelId: input.slackChannelId as string | undefined, reminderLeadSeconds: input.reminderLeadSeconds as number } });
      await recordPrivilegedCommand(tx, { actor, requestId, commandKey, action: "kanban.cadence.created", resourceType: "kanban_cadence", resourceId: row.id, payload: input, response: row, activity: { cadenceId: row.id, teamId, workflowId } });
      return row;
    });
  }
  async updateCadence(id: string, input: Record<string, unknown>, actor: TransitionActor, requestId: string, commandKey: string) {
    return getPrisma().$transaction(async (tx) => {
      const replay = await findValidIdempotencyReplay(tx, { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: commandKey });
      if (replay) return JSON.parse(JSON.stringify(replay.response));
      const existing = await tx.kanbanCadenceDefinition.findFirst({ where: { id, workspaceId: actor.workspaceId } });
      if (!existing) throw new KanbanError("KANBAN_POLICY_INVALID", "Cadence was not found.");
      await authorizeScopedManager(tx, actor, existing.teamId, existing.workflowId, "review.manage");
      const teamId = input.teamId === undefined ? existing.teamId : input.teamId as string | undefined;
      const workflowId = input.workflowId === undefined ? existing.workflowId : input.workflowId as string | undefined;
      await authorizeScopedManager(tx, actor, teamId, workflowId, "review.manage");
      const participants = input.participants === undefined ? undefined : (input.participants as string[]);
      const facilitatorId = input.facilitatorId as string | undefined;
      await assertActiveWorkspaceMembers(tx, actor.workspaceId, [facilitatorId, ...(participants ?? [])], "Cadence participants");
      const row = await tx.kanbanCadenceDefinition.update({ where: { id }, data: {
        teamId, workflowId, type: input.type as never, name: input.title as string | undefined, frequency: input.frequency as string | undefined,
        nextReviewAt: input.nextReviewAt ? new Date(input.nextReviewAt as string) : undefined, requiredMetrics: input.requiredMetrics as Prisma.InputJsonValue | undefined,
        defaultAgenda: input.agenda as Prisma.InputJsonValue | undefined, facilitatorId, participantIds: participants as Prisma.InputJsonValue | undefined,
        slackChannelId: input.slackChannelId as string | undefined, reminderLeadSeconds: input.reminderLeadSeconds as number | undefined,
      } });
      await recordPrivilegedCommand(tx, { actor, requestId, commandKey, action: "kanban.cadence.updated", resourceType: "kanban_cadence", resourceId: id, payload: input, response: row, activity: { cadenceId: id, teamId, workflowId } });
      return row;
    });
  }

  async listReviews(actor: TransitionActor) {
    const prisma = getPrisma(); const cadenceIds = actor.role === "admin" ? undefined : (await prisma.kanbanCadenceDefinition.findMany({ where: { workspaceId: actor.workspaceId, OR: [{ teamId: null }, { teamId: { in: actor.teamIds } }] }, select: { id: true } })).map((cadence) => cadence.id); const reviews = await prisma.kanbanReviewSession.findMany({ where: { workspaceId: actor.workspaceId, cadenceId: cadenceIds ? { in: cadenceIds } : undefined }, orderBy: { scheduledAt: "desc" } });
    return Promise.all(reviews.map(async (review) => ({ ...review, snapshot: await prisma.kanbanReviewSnapshot.findUnique({ where: { reviewId: review.id } }), decisions: await prisma.kanbanDecision.findMany({ where: { reviewId: review.id } }) })));
  }
  async createReview(input: { cadenceId: string; title: string; scheduledAt: string }, actor: TransitionActor, requestId: string, commandKey: string) {
    return getPrisma().$transaction(async (tx) => {
      const replay = await findValidIdempotencyReplay(tx, { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: commandKey });
      if (replay) return JSON.parse(JSON.stringify(replay.response));
      const cadence = await tx.kanbanCadenceDefinition.findFirst({ where: { id: input.cadenceId, workspaceId: actor.workspaceId } });
      if (!cadence) throw new KanbanError("KANBAN_POLICY_INVALID", "Cadence was not found.");
      await authorizeScopedManager(tx, actor, cadence.teamId, cadence.workflowId, "review.manage");
      const row = await tx.kanbanReviewSession.create({ data: { workspaceId: actor.workspaceId, cadenceId: cadence.id, title: input.title, scheduledAt: new Date(input.scheduledAt), facilitatorId: cadence.facilitatorId, agendaNotes: JSON.parse(JSON.stringify(cadence.defaultAgenda)) as Prisma.InputJsonValue } });
      await recordPrivilegedCommand(tx, { actor, requestId, commandKey, action: "kanban.review.created", resourceType: "kanban_review", resourceId: row.id, payload: input, response: row, activity: { reviewId: row.id, cadenceId: cadence.id } });
      return row;
    });
  }
  async startReview(id: string, teamId: string, actor: TransitionActor, requestId: string, commandKey: string) {
    const prisma = getPrisma();
    const replay = await prisma.$transaction((tx) => findValidIdempotencyReplay(tx, { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: commandKey }));
    if (replay) return JSON.parse(JSON.stringify(replay.response));
    const review = await prisma.kanbanReviewSession.findFirst({ where: { id, workspaceId: actor.workspaceId } });
    if (!review) throw new KanbanError("KANBAN_POLICY_INVALID", "Review was not found.");
    const cadence = await prisma.kanbanCadenceDefinition.findFirst({ where: { id: review.cadenceId, workspaceId: actor.workspaceId }, select: { teamId: true, workflowId: true } });
    if (!cadence) throw new KanbanError("KANBAN_POLICY_INVALID", "The review cadence was not found.");
    if (cadence.teamId && cadence.teamId !== teamId) throw new KanbanError("FORBIDDEN", "The review is scoped to a different team.");
    await authorizeScopedManager(prisma, actor, cadence.teamId ?? teamId, cadence.workflowId, "review.manage");
    const metricResult = await this.getMetrics(teamId, actor);
    const { metrics, source } = metricResult;
    const datasetVersion = source.datasetVersion;
    return prisma.$transaction(async (tx) => {
      const transactionReplay = await findValidIdempotencyReplay(tx, { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: commandKey });
      if (transactionReplay) return JSON.parse(JSON.stringify(transactionReplay.response));
      const current = await tx.kanbanReviewSession.findFirst({ where: { id, workspaceId: actor.workspaceId } });
      if (!current || current.status !== "scheduled") throw new KanbanError("KANBAN_POLICY_INVALID", "Only a scheduled review can be started.");
      await tx.kanbanReviewSnapshot.create({ data: { workspaceId: actor.workspaceId, reviewId: id, datasetVersion, metrics: JSON.parse(JSON.stringify(metrics)) as Prisma.InputJsonValue, filters: { teamId } } });
      const row = await tx.kanbanReviewSession.update({ where: { id }, data: { status: "active", startedAt: new Date() } });
      await recordPrivilegedCommand(tx, { actor, requestId, commandKey, action: "kanban.review.started", resourceType: "kanban_review", resourceId: id, payload: { id, teamId }, response: row, activity: { reviewId: id, teamId, datasetVersion } });
      return row;
    });
  }
  async completeReview(id: string, actor: TransitionActor, requestId: string, commandKey: string) {
    return getPrisma().$transaction(async (tx) => {
      const replay = await findValidIdempotencyReplay(tx, { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: commandKey });
      if (replay) return JSON.parse(JSON.stringify(replay.response));
      const row = await tx.kanbanReviewSession.findFirst({ where: { id, workspaceId: actor.workspaceId } });
      if (!row) throw new KanbanError("KANBAN_POLICY_INVALID", "Review was not found.");
      const cadence = await tx.kanbanCadenceDefinition.findFirst({ where: { id: row.cadenceId, workspaceId: actor.workspaceId }, select: { teamId: true, workflowId: true } });
      if (!cadence) throw new KanbanError("KANBAN_POLICY_INVALID", "The review cadence was not found.");
      await authorizeScopedManager(tx, actor, cadence.teamId, cadence.workflowId, "review.manage");
      if (row.status !== "active") throw new KanbanError("KANBAN_POLICY_INVALID", "Only an active review can be completed.");
      const updated = await tx.kanbanReviewSession.update({ where: { id }, data: { status: "completed", completedAt: new Date() } });
      await recordPrivilegedCommand(tx, { actor, requestId, commandKey, action: "kanban.review.completed", resourceType: "kanban_review", resourceId: id, payload: { id }, response: updated, activity: { reviewId: id, cadenceId: row.cadenceId } });
      return updated;
    });
  }

  async createReviewDecision(
    reviewId: string,
    input: { text: string; ownerId: string; dueAt?: string; links: Array<{ targetType: string; targetId: string }> },
    actor: TransitionActor,
    requestId: string,
    commandKey: string,
  ) {
    return getPrisma().$transaction(async (tx) => {
      const replay = await findValidIdempotencyReplay(tx, { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: commandKey });
      if (replay) return JSON.parse(JSON.stringify(replay.response));
      const review = await tx.kanbanReviewSession.findFirst({ where: { id: reviewId, workspaceId: actor.workspaceId } });
      if (!review) throw new KanbanError("KANBAN_POLICY_INVALID", "Review was not found.");
      if (review.status !== "active") throw new KanbanError("KANBAN_POLICY_INVALID", "Decisions can only be recorded during an active review.");
      const cadence = await tx.kanbanCadenceDefinition.findFirst({ where: { id: review.cadenceId, workspaceId: actor.workspaceId }, select: { teamId: true, workflowId: true } });
      if (!cadence) throw new KanbanError("KANBAN_POLICY_INVALID", "The review cadence was not found.");
      await authorizeScopedManager(tx, actor, cadence.teamId, cadence.workflowId, "review.manage");
      await assertActiveWorkspaceMembers(tx, actor.workspaceId, [input.ownerId], "Decision owner");
      for (const link of input.links) {
        const exists = link.targetType === "issue"
          ? await tx.issue.findFirst({ where: { id: link.targetId, workspaceId: actor.workspaceId }, select: { id: true } })
          : link.targetType === "project"
            ? await tx.project.findFirst({ where: { id: link.targetId, workspaceId: actor.workspaceId }, select: { id: true } })
            : link.targetType === "initiative"
              ? await tx.initiative.findFirst({ where: { id: link.targetId, workspaceId: actor.workspaceId }, select: { id: true } })
              : link.targetType === "experiment"
                ? await tx.kanbanExperiment.findFirst({ where: { id: link.targetId, workspaceId: actor.workspaceId }, select: { id: true } })
                : await tx.kanbanPolicy.findFirst({ where: { id: link.targetId, workspaceId: actor.workspaceId }, select: { id: true } });
        if (!exists) throw new KanbanError("FORBIDDEN", `Linked ${link.targetType} is not available in this workspace.`);
      }
      const decision = await tx.kanbanDecision.create({
        data: {
          workspaceId: actor.workspaceId,
          reviewId,
          text: input.text,
          ownerId: input.ownerId,
          dueAt: input.dueAt ? new Date(input.dueAt) : undefined,
          links: input.links as Prisma.InputJsonValue,
        },
      });
      await recordPrivilegedCommand(tx, { actor, requestId, commandKey, action: "kanban.review.decision.created", resourceType: "kanban_decision", resourceId: decision.id, payload: input, response: decision, activity: { reviewId, decisionId: decision.id, ownerId: input.ownerId } });
      return decision;
    });
  }

  async updateReviewDecision(
    reviewId: string,
    decisionId: string,
    completed: boolean,
    actor: TransitionActor,
    requestId: string,
    commandKey: string,
  ) {
    return getPrisma().$transaction(async (tx) => {
      const replay = await findValidIdempotencyReplay(tx, { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: commandKey });
      if (replay) return JSON.parse(JSON.stringify(replay.response));
      const decision = await tx.kanbanDecision.findFirst({ where: { id: decisionId, reviewId, workspaceId: actor.workspaceId } });
      if (!decision) throw new KanbanError("KANBAN_POLICY_INVALID", "Review decision was not found.");
      const review = await tx.kanbanReviewSession.findFirst({ where: { id: reviewId, workspaceId: actor.workspaceId }, select: { cadenceId: true } });
      const cadence = review ? await tx.kanbanCadenceDefinition.findFirst({ where: { id: review.cadenceId, workspaceId: actor.workspaceId }, select: { teamId: true, workflowId: true } }) : null;
      if (!cadence) throw new KanbanError("KANBAN_POLICY_INVALID", "The review cadence was not found.");
      if (decision.ownerId !== actor.userId) await authorizeScopedManager(tx, actor, cadence.teamId, cadence.workflowId, "review.manage");
      else if (cadence.teamId) assertTeamAccess(actor, actor.workspaceId, cadence.teamId);
      const updated = await tx.kanbanDecision.update({ where: { id: decisionId }, data: { completedAt: completed ? new Date() : null } });
      await recordPrivilegedCommand(tx, { actor, requestId, commandKey, action: completed ? "kanban.review.decision.completed" : "kanban.review.decision.reopened", resourceType: "kanban_decision", resourceId: decisionId, payload: { reviewId, completed }, response: updated, activity: { reviewId, decisionId, ownerId: decision.ownerId, completed } });
      return updated;
    });
  }

  async listReplenishmentDecisions(teamId: string, actor: TransitionActor) {
    assertTeamAccess(actor, actor.workspaceId, teamId);
    return getPrisma().replenishmentDecision.findMany({
      where: { workspaceId: actor.workspaceId, teamId },
      orderBy: { decidedAt: "desc" },
      take: 100,
    });
  }

  async listExperiments(actor: TransitionActor) { const prisma = getPrisma(); const workflowIds = actor.role === "admin" ? undefined : (await prisma.team.findMany({ where: { workspaceId: actor.workspaceId, id: { in: actor.teamIds }, isArchived: false, workflowId: { not: null } }, select: { workflowId: true } })).map((team) => team.workflowId!).filter(Boolean); return prisma.kanbanExperiment.findMany({ where: { workspaceId: actor.workspaceId, workflowId: workflowIds ? { in: workflowIds } : undefined }, orderBy: { createdAt: "desc" } }); }
  async createExperiment(input: Record<string, unknown>, actor: TransitionActor, requestId: string, commandKey: string) {
    return getPrisma().$transaction(async (tx) => {
      const replay = await findValidIdempotencyReplay(tx, { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: commandKey });
      if (replay) return JSON.parse(JSON.stringify(replay.response));
      await authorizeScopedManager(tx, actor, undefined, input.workflowId as string, "experiment.manage");
      await assertActiveWorkspaceMembers(tx, actor.workspaceId, [input.ownerId as string | undefined], "Experiment owner");
      const now = new Date();
      const row = await tx.kanbanExperiment.create({ data: { workspaceId: actor.workspaceId, workflowId: input.workflowId as string, title: input.title as string, problemStatement: input.problem as string, hypothesis: input.hypothesis as string, baselineStart: new Date((input.baselineStart as string | undefined) ?? now), baselineEnd: new Date((input.baselineEnd as string | undefined) ?? now), baselineMetrics: input.baseline as Prisma.InputJsonValue, proposedChange: (input.proposedChange ?? {}) as Prisma.InputJsonValue, targetResult: JSON.stringify(input.target), startDate: now, reviewDate: new Date(input.reviewAt as string), ownerId: input.ownerId as string } });
      await recordPrivilegedCommand(tx, { actor, requestId, commandKey, action: "kanban.experiment.created", resourceType: "kanban_experiment", resourceId: row.id, payload: input, response: row, activity: { experimentId: row.id, workflowId: row.workflowId } });
      return row;
    });
  }
  async updateExperiment(id: string, input: Record<string, unknown>, actor: TransitionActor, requestId: string, commandKey: string) {
    return getPrisma().$transaction(async (tx) => {
      const replay = await findValidIdempotencyReplay(tx, { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: commandKey });
      if (replay) return JSON.parse(JSON.stringify(replay.response));
      const row = await tx.kanbanExperiment.findFirst({ where: { id, workspaceId: actor.workspaceId } });
      if (!row) throw new KanbanError("KANBAN_POLICY_INVALID", "Experiment was not found.");
      await authorizeScopedManager(tx, actor, undefined, row.workflowId, "experiment.manage");
      const updated = await tx.kanbanExperiment.update({ where: { id }, data: { status: input.status as never, resultSnapshot: input.resultSnapshot as Prisma.InputJsonValue | undefined, conclusion: input.conclusion as string | undefined } });
      await recordPrivilegedCommand(tx, { actor, requestId, commandKey, action: "kanban.experiment.updated", resourceType: "kanban_experiment", resourceId: id, payload: input, response: updated, activity: { experimentId: id, workflowId: row.workflowId, status: updated.status } });
      return updated;
    });
  }

  private forecastRequestHash(input: ForecastInput, timezone: string, today: string) {
    return createHash("sha256").update(JSON.stringify({ ...input, timezone, today })).digest("hex");
  }

  private async loadForecastDataset(input: ForecastInput, workspaceId: string, knownTimezone?: string) {
    const prisma = getPrisma();
    const team = knownTimezone
      ? { workspace: { timezone: knownTimezone } }
      : await prisma.team.findFirst({ where: { id: input.teamId, workspaceId, workflowId: input.workflowId }, select: { id: true, workspace: { select: { timezone: true } } } });
    if (!team) throw new KanbanError("FORBIDDEN", "You do not have access to this team.");
    const now = new Date();
    const since = new Date(now.getTime() - input.historyDays * 86_400_000);
    const runs = await prisma.issueFlowRun.findMany({ where: { teamId: input.teamId, workflowId: input.workflowId, classOfService: input.classOfService, dataQuality: "exact", deliveredAt: { gte: since }, cancelledAt: null }, select: { id: true, deliveredAt: true }, orderBy: { deliveredAt: "asc" } });
    const counts = new Map<string, number>();
    for (const run of runs) if (run.deliveredAt) { const date = bucketDate(run.deliveredAt, team.workspace.timezone); counts.set(date, (counts.get(date) ?? 0) + 1); }
    const today = bucketDate(now, team.workspace.timezone);
    const history = Array.from({ length: input.historyDays }, (_, index) => {
      const date = new Date(now.getTime() - (input.historyDays - 1 - index) * 86_400_000);
      return { date: bucketDate(date, team.workspace.timezone), delivered: counts.get(bucketDate(date, team.workspace.timezone)) ?? 0 };
    });
    const datasetVersion = createHash("sha256").update(runs.map((run) => `${run.id}:${run.deliveredAt?.toISOString() ?? ""}`).join("|")).digest("hex");
    const inputHash = `${this.forecastRequestHash(input, team.workspace.timezone, today)}:${datasetVersion}`;
    return { history, datasetVersion, inputHash };
  }

  private async computeForecast(input: ForecastInput, workspaceId: string, timezone: string) {
    const prisma = getPrisma();
    const requestHash = this.forecastRequestHash(input, timezone, bucketDate(new Date(), timezone));
    const cached = await prisma.forecastCache.findFirst({
      where: {
        workspaceId,
        teamId: input.teamId,
        workflowId: input.workflowId,
        classOfService: input.classOfService,
        inputHash: { startsWith: `${requestHash}:` },
        expiresAt: { gt: new Date() },
      },
      orderBy: { createdAt: "desc" },
    });
    if (cached && cached.expiresAt > new Date()) return cached.result;
    const dataset = await this.loadForecastDataset(input, workspaceId, timezone);
    const result = deterministicForecast({ history: dataset.history, mode: input.mode, horizonDays: input.horizonDays, itemCount: input.itemCount, simulations: input.simulations, seed: input.seed });
    await prisma.forecastCache.upsert({ where: { workspaceId_inputHash: { workspaceId, inputHash: dataset.inputHash } }, update: { result: result as unknown as Prisma.InputJsonValue, expiresAt: new Date(Date.now() + 3_600_000), datasetVersion: dataset.datasetVersion }, create: { workspaceId, teamId: input.teamId, workflowId: input.workflowId, classOfService: input.classOfService, datasetVersion: dataset.datasetVersion, inputHash: dataset.inputHash, result: result as unknown as Prisma.InputJsonValue, expiresAt: new Date(Date.now() + 3_600_000) } });
    return result;
  }

  async forecast(input: ForecastInput, actor: TransitionActor) {
    const prisma = getPrisma(); const team = await prisma.team.findFirst({ where: { id: input.teamId, workspaceId: actor.workspaceId, workflowId: input.workflowId }, select: { id: true, workspace: { select: { timezone: true } } } });
    if (!team || (actor.role !== "admin" && !actor.teamIds.includes(team.id))) throw new KanbanError("FORBIDDEN", "You do not have access to this team.");
    return this.computeForecast(input, actor.workspaceId, team.workspace.timezone);
  }

  async requestForecast(input: ForecastInput, actor: TransitionActor, requestId: string, commandKey: string) {
    const operations = estimateForecastOperations(input);
    if (operations > MAX_FORECAST_OPERATIONS) throw new KanbanError("RATE_LIMITED", "The requested forecast exceeds the worker compute budget. Reduce the horizon, item count, or simulation count.", { operations, maximum: MAX_FORECAST_OPERATIONS });
    const prisma = getPrisma();
    const team = await prisma.team.findFirst({ where: { id: input.teamId, workspaceId: actor.workspaceId, workflowId: input.workflowId }, select: { id: true } });
    if (!team || (actor.role !== "admin" && !actor.teamIds.includes(team.id))) throw new KanbanError("FORBIDDEN", "You do not have access to this team.");
    const dataset = await this.loadForecastDataset(input, actor.workspaceId);
    return prisma.$transaction(async (tx) => {
      const replay = await findValidIdempotencyReplay(tx, { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: commandKey });
      if (replay) return JSON.parse(JSON.stringify(replay.response)) as { status: "queued"; jobId: string; operations: number };
      await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${dataset.inputHash}, 1))`);
      let job = await tx.forecastJob.findUnique({ where: { workspaceId_inputHash: { workspaceId: actor.workspaceId, inputHash: dataset.inputHash } } });
      if (!job) {
        job = await tx.forecastJob.create({
          data: {
            workspaceId: actor.workspaceId,
            actorId: actor.userId,
            teamId: input.teamId,
            workflowId: input.workflowId,
            classOfService: input.classOfService,
            input: { request: input, history: dataset.history } as unknown as Prisma.InputJsonValue,
            inputHash: dataset.inputHash,
            datasetVersion: dataset.datasetVersion,
            operationBudget: MAX_FORECAST_OPERATIONS,
            expiresAt: new Date(Date.now() + 3_600_000),
          },
        });
      } else if ((job.status === "failed" || job.status === "cancelled") && job.attempts < 8) {
        job = await tx.forecastJob.update({
          where: { id: job.id },
          data: { status: "pending", errorCode: null, errorMessage: null, completedAt: null, cancelRequestedAt: null },
        });
      }
      await tx.outboxEvent.upsert({
        where: { deduplicationKey: `forecast-job:${job.id}:${job.attempts}` },
        update: {},
        create: {
          workspaceId: actor.workspaceId,
          eventType: "kanban.forecast.run",
          aggregateType: "forecast_job",
          aggregateId: job.id,
          payload: { forecastJobId: job.id, requestId, actorId: actor.userId },
          deduplicationKey: `forecast-job:${job.id}:${job.attempts}`,
        },
      });
      await tx.activity.create({
        data: {
          workspaceId: actor.workspaceId,
          actorId: actor.userId,
          eventType: "kanban.forecast.queued",
          newValue: { forecastJobId: job.id, teamId: input.teamId, workflowId: input.workflowId, operations },
          requestId,
        },
      });
      await tx.auditEvent.create({
        data: {
          workspaceId: actor.workspaceId,
          actorId: actor.userId,
          action: "kanban.forecast.queued",
          resourceType: "forecast_job",
          resourceId: job.id,
          requestId,
          metadata: { teamId: input.teamId, workflowId: input.workflowId, operations },
        },
      });
      const response = { status: "queued" as const, jobId: job.id, operations };
      await tx.idempotencyKey.create({
        data: {
          workspaceId: actor.workspaceId,
          actorId: actor.userId,
          keyHash: commandKey,
          payloadHash: createHash("sha256").update(JSON.stringify(input)).digest("hex"),
          response: response as unknown as Prisma.InputJsonValue,
          expiresAt: idempotencyRetentionUntil(),
        },
      });
      return response;
    });
  }

  async getForecastJob(id: string, actor: TransitionActor) {
    const prisma = getPrisma();
    const job = await prisma.forecastJob.findFirst({ where: { id, workspaceId: actor.workspaceId } });
    if (!job || (actor.role !== "admin" && !actor.teamIds.includes(job.teamId))) throw new KanbanError("NOT_FOUND", "The forecast job was not found.");
    return { id: job.id, status: job.status, result: job.result, errorCode: job.errorCode, errorMessage: job.errorMessage, operationBudget: job.operationBudget, completedOperations: job.completedOperations, checkpoint: job.checkpoint, heartbeatAt: job.heartbeatAt, cancelRequestedAt: job.cancelRequestedAt, createdAt: job.createdAt, startedAt: job.startedAt, completedAt: job.completedAt };
  }

  async cancelForecastJob(id: string, actor: TransitionActor, requestId: string, commandKey: string) {
    const prisma = getPrisma();
    return prisma.$transaction(async (tx) => {
      const replay = await findValidIdempotencyReplay(tx, { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: commandKey });
      if (replay) return JSON.parse(JSON.stringify(replay.response));
      const job = await tx.forecastJob.findFirst({ where: { id, workspaceId: actor.workspaceId } });
      if (!job || (actor.role !== "admin" && !actor.teamIds.includes(job.teamId))) throw new KanbanError("NOT_FOUND", "The forecast job was not found.");
      const terminal = ["completed", "failed", "dead_letter", "cancelled"].includes(job.status);
      const updated = terminal ? job : await tx.forecastJob.update({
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
          eventType: "kanban.forecast.cancel_requested",
          newValue: { forecastJobId: id, previousStatus: job.status, status: updated.status },
          requestId,
        },
      });
      await tx.auditEvent.create({
        data: {
          workspaceId: actor.workspaceId,
          actorId: actor.userId,
          action: "kanban.forecast.cancel_requested",
          resourceType: "forecast_job",
          resourceId: id,
          requestId,
          metadata: { previousStatus: job.status, status: updated.status, cancellationRequested: !terminal },
        },
      });
      await tx.outboxEvent.upsert({
        where: { deduplicationKey: `forecast-job-cancel:${id}` },
        update: {},
        create: {
          workspaceId: actor.workspaceId,
          eventType: "forecast.job.cancel.requested",
          aggregateType: "forecast_job",
          aggregateId: id,
          payload: { forecastJobId: id, requestId, actorId: actor.userId },
          deduplicationKey: `forecast-job-cancel:${id}`,
        },
      });
      const response = { id, status: updated.status, cancellationRequested: !terminal };
      await tx.idempotencyKey.create({
        data: {
          workspaceId: actor.workspaceId,
          actorId: actor.userId,
          keyHash: commandKey,
          payloadHash: createHash("sha256").update(JSON.stringify({ id })).digest("hex"),
          response: response as unknown as Prisma.InputJsonValue,
          expiresAt: idempotencyRetentionUntil(),
        },
      });
      return response;
    });
  }

  async runForecastJob(id: string, workspaceId: string) {
    const prisma = getPrisma();
    const staleBefore = new Date(Date.now() - 5 * 60_000);
    const claimed = await prisma.forecastJob.updateMany({ where: { id, workspaceId, attempts: { lt: 8 }, OR: [{ status: "pending" }, { status: "failed" }, { status: "processing", heartbeatAt: { lt: staleBefore } }] }, data: { status: "processing", startedAt: new Date(), heartbeatAt: new Date(), attempts: { increment: 1 } } });
    if (!claimed.count) {
      const existing = await prisma.forecastJob.findFirst({ where: { id, workspaceId } });
      return existing?.status === "completed" ? { status: "completed" as const } : existing?.status === "cancelled" ? { status: "cancelled" as const } : existing?.status === "failed" || existing?.status === "dead_letter" ? { status: existing.status, errorCode: existing.errorCode ?? "INTERNAL_ERROR" } : { status: "processing" as const };
    }
    let job = await prisma.forecastJob.findFirst({ where: { id, workspaceId } });
    if (!job) throw new KanbanError("NOT_FOUND", "The forecast job was not found.");
    try {
      if (job.cancelRequestedAt) throw new ForecastCancelledError();
      const stored = job.input as unknown as { request?: ForecastInput; history?: Array<{ date: string; delivered: number }> };
      if (!stored.request || !stored.history) throw new KanbanError("VALIDATION_FAILED", "The forecast job does not contain a frozen input dataset.");
      const computed = await deterministicForecastWithBudget(
        {
          history: stored.history,
          mode: stored.request.mode,
          horizonDays: stored.request.horizonDays,
          itemCount: stored.request.itemCount,
          simulations: stored.request.simulations,
          seed: stored.request.seed,
          now: job.createdAt,
        },
        {
          operationBudget: job.operationBudget,
          checkpoint: job.checkpoint as unknown as ForecastCheckpoint | undefined,
          isCancelled: async () => {
            const current = await prisma.forecastJob.findFirst({ where: { id, workspaceId }, select: { cancelRequestedAt: true } });
            return Boolean(current?.cancelRequestedAt);
          },
          onCheckpoint: async (checkpoint) => {
            await prisma.forecastJob.update({
              where: { id },
              data: { checkpoint: checkpoint as unknown as Prisma.InputJsonValue, completedOperations: checkpoint.operations, heartbeatAt: new Date() },
            });
          },
        },
      );
      await prisma.$transaction(async (tx) => {
        await tx.forecastCache.upsert({
          where: { workspaceId_inputHash: { workspaceId, inputHash: job!.inputHash } },
          update: { result: computed.result as unknown as Prisma.InputJsonValue, expiresAt: new Date(Date.now() + 3_600_000), datasetVersion: job!.datasetVersion! },
          create: { workspaceId, teamId: job!.teamId, workflowId: job!.workflowId, classOfService: job!.classOfService, datasetVersion: job!.datasetVersion!, inputHash: job!.inputHash, result: computed.result as unknown as Prisma.InputJsonValue, expiresAt: new Date(Date.now() + 3_600_000) },
        });
        await tx.forecastJob.update({ where: { id }, data: { status: "completed", result: computed.result as unknown as Prisma.InputJsonValue, completedOperations: computed.checkpoint.operations, checkpoint: computed.checkpoint as unknown as Prisma.InputJsonValue, heartbeatAt: new Date(), completedAt: new Date(), errorCode: null, errorMessage: null } });
      });
      return { status: "completed" as const };
    } catch (error) {
      if (error instanceof ForecastCancelledError) {
        await prisma.forecastJob.update({ where: { id }, data: { status: "cancelled", completedAt: new Date(), heartbeatAt: new Date() } });
        recordSecurityEvent("worker_cancelled", { workspace_id: workspaceId, job_id: id, job_type: "forecast", consumed: job.completedOperations });
        return { status: "cancelled" as const };
      }
      const code = error && typeof error === "object" && "code" in error && typeof error.code === "string" ? error.code : "INTERNAL_ERROR";
      const message = error instanceof Error ? error.message : "Forecast execution failed.";
      job = await prisma.forecastJob.findFirst({ where: { id, workspaceId } });
      const status = (job?.attempts ?? 8) >= 8 ? "dead_letter" : "failed";
      await prisma.forecastJob.update({ where: { id }, data: { status, errorCode: code, errorMessage: message.slice(0, 1_000), completedAt: new Date(), heartbeatAt: new Date() } });
      if (code === "RATE_LIMITED") recordSecurityEvent("worker_budget_exceeded", { workspace_id: workspaceId, job_id: id, job_type: "forecast", budget: job?.operationBudget, consumed: job?.completedOperations });
      return { status, errorCode: code };
    }
  }

  async demandCapability(actor: TransitionActor) { const prisma = getPrisma(); const [arrivals, deliveries, cancellations, abandoned] = await Promise.all([prisma.issue.count({ where: { workspaceId: actor.workspaceId } }), prisma.issueFlowRun.count({ where: { workspaceId: actor.workspaceId, deliveredAt: { not: null } } }), prisma.issueFlowRun.count({ where: { workspaceId: actor.workspaceId, cancelledAt: { not: null } } }), prisma.issueFlowRun.count({ where: { workspaceId: actor.workspaceId, exitReason: "abandoned" } })]); return { arrivals, deliveries, cancellations, abandoned, risk: arrivals > deliveries ? "demand_exceeds_capability" : "balanced" }; }
  async serviceNetwork(actor: TransitionActor) { const prisma = getPrisma(); const [workflows, relationships] = await Promise.all([prisma.workflow.findMany({ where: { workspaceId: actor.workspaceId }, include: { teams: { select: { id: true, name: true } } } }), prisma.serviceRelationship.findMany({ where: { workspaceId: actor.workspaceId } })]); const wip = await prisma.issue.groupBy({ by: ["teamId"], where: { workspaceId: actor.workspaceId, committedAt: { not: null }, deliveredAt: null, archivedAt: null }, _count: true }); return { workflows: workflows.map((workflow) => ({ id: workflow.id, name: workflow.name, teams: workflow.teams, wip: workflow.teams.reduce((sum, team) => sum + (wip.find((entry) => entry.teamId === team.id)?._count ?? 0), 0) })), relationships }; }

  async createBlock(issueId: string, input: { category: string; reason: string; ownerId?: string; expectedResolutionAt?: string; escalationAt?: string; blockingIssueId?: string; externalUrl?: string }, actor: TransitionActor, idempotencyKey?: string) {
    const prisma = getPrisma();
    return prisma.$transaction(async (tx) => {
      const issue = await tx.issue.findFirst({ where: { id: issueId, workspaceId: actor.workspaceId }, select: { id: true, teamId: true, stateId: true, blockedFromStateId: true } });
      if (!issue) throw new KanbanError("NOT_FOUND", "The issue was not found.");
      assertTeamAccess(actor, actor.workspaceId, issue.teamId, "issue.write");
      const payloadHash = createHash("sha256").update(JSON.stringify({ issueId, input })).digest("hex");
      if (idempotencyKey) { const replay = await findValidIdempotencyReplay(tx, { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: idempotencyKey }); if (replay) { if (replay.payloadHash !== payloadHash) throw Object.assign(new Error("The idempotency key was already used with a different request."), { code: "CONFLICT" }); return JSON.parse(JSON.stringify(replay.response)); } }
      if (input.ownerId) { const owner = await tx.membership.findFirst({ where: { workspaceId: actor.workspaceId, userId: input.ownerId, status: "active" }, select: { userId: true } }); if (!owner) throw new KanbanError("FORBIDDEN", "The blocker owner is not an active workspace member."); }
      if (input.blockingIssueId) {
        const linked = await tx.issue.findFirst({ where: { id: input.blockingIssueId, workspaceId: actor.workspaceId }, select: { id: true } });
        if (!linked) throw new KanbanError("FORBIDDEN", "The blocking issue is not visible in this workspace.");
      }
      const block = await tx.issueBlock.create({ data: { workspaceId: actor.workspaceId, issueId, category: input.category, reason: input.reason, ownerId: input.ownerId, expectedResolutionAt: input.expectedResolutionAt ? new Date(input.expectedResolutionAt) : undefined, escalationAt: input.escalationAt ? new Date(input.escalationAt) : undefined, blockingIssueId: input.blockingIssueId, externalUrl: input.externalUrl } });
      if (!issue.blockedFromStateId) await tx.issue.update({ where: { id: issueId }, data: { blockedFromStateId: issue.stateId } });
      await tx.activity.create({ data: { workspaceId: actor.workspaceId, issueId, actorId: actor.userId, eventType: "issue.blocked", newValue: { blockId: block.id, category: block.category }, requestId: crypto.randomUUID() } });
      await tx.outboxEvent.create({ data: { workspaceId: actor.workspaceId, eventType: "kanban.block.created", aggregateType: "issue", aggregateId: issueId, payload: { issueId, blockId: block.id }, deduplicationKey: `block-created:${block.id}` } });
      if (idempotencyKey) await tx.idempotencyKey.create({ data: { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: idempotencyKey, payloadHash, response: JSON.parse(JSON.stringify(block)) as Prisma.InputJsonValue, expiresAt: idempotencyRetentionUntil() } });
      return block;
    });
  }

  async listBlocks(issueId: string, actor: TransitionActor) {
    const prisma = getPrisma();
    const issue = await prisma.issue.findFirst({ where: { id: issueId, workspaceId: actor.workspaceId }, select: { teamId: true } });
    if (!issue) throw new KanbanError("NOT_FOUND", "The issue was not found.");
    assertTeamAccess(actor, actor.workspaceId, issue.teamId, "issue.read");
    return prisma.issueBlock.findMany({ where: { workspaceId: actor.workspaceId, issueId }, orderBy: { startedAt: "desc" } });
  }

  async resolveBlock(blockId: string, resolution: string, actor: TransitionActor, idempotencyKey?: string) {
    const prisma = getPrisma();
    return prisma.$transaction(async (tx) => {
      const block = await tx.issueBlock.findFirst({ where: { id: blockId, workspaceId: actor.workspaceId } });
      if (!block) throw new KanbanError("NOT_FOUND", "Blocker was not found.");
      if (block.resolvedAt) throw new KanbanError("CONFLICT", "The blocker has already been resolved.");
      const issue = await tx.issue.findFirst({ where: { id: block.issueId, workspaceId: actor.workspaceId }, select: { id: true, teamId: true, activeFlowRunId: true } });
      if (!issue) throw new KanbanError("NOT_FOUND", "Blocked issue was not found.");
      assertTeamAccess(actor, actor.workspaceId, issue.teamId, "block.resolve");
      const payloadHash = createHash("sha256").update(JSON.stringify({ blockId, resolution })).digest("hex");
      if (idempotencyKey) { const replay = await findValidIdempotencyReplay(tx, { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: idempotencyKey }); if (replay) { if (replay.payloadHash !== payloadHash) throw Object.assign(new Error("The idempotency key was already used with a different request."), { code: "CONFLICT" }); return JSON.parse(JSON.stringify(replay.response)); } }
      const now = new Date();
      const resolved = await tx.issueBlock.update({ where: { id: blockId }, data: { resolution, resolvedAt: now } });
      const remainingBlocks = await tx.issueBlock.findMany({ where: { issueId: block.issueId } });
      if (issue.activeFlowRunId) {
        const run = await tx.issueFlowRun.findUnique({ where: { id: issue.activeFlowRunId }, select: { committedAt: true } });
        if (run) {
          const intervals = remainingBlocks.filter((candidate) => candidate.startedAt >= run.committedAt).map((candidate) => ({ start: candidate.startedAt.getTime(), end: (candidate.resolvedAt ?? now).getTime() })).sort((left, right) => left.start - right.start);
          let blockedMs = 0; let end = 0;
          for (const interval of intervals) { if (interval.start > end) blockedMs += Math.max(0, interval.end - interval.start); else if (interval.end > end) blockedMs += interval.end - end; end = Math.max(end, interval.end); }
          await tx.issueFlowRun.update({ where: { id: issue.activeFlowRunId }, data: { blockedTimeSeconds: Math.floor(blockedMs / 1000) } });
        }
      }
      if (!remainingBlocks.some((candidate) => !candidate.resolvedAt)) await tx.issue.update({ where: { id: block.issueId }, data: { blockedFromStateId: null } });
      await tx.activity.create({ data: { workspaceId: actor.workspaceId, issueId: block.issueId, actorId: actor.userId, eventType: "issue.unblocked", newValue: { blockId, resolution }, requestId: crypto.randomUUID() } });
      await tx.outboxEvent.create({ data: { workspaceId: actor.workspaceId, eventType: "kanban.block.resolved", aggregateType: "issue", aggregateId: block.issueId, payload: { issueId: block.issueId, blockId }, deduplicationKey: `block-resolved:${blockId}` } });
      if (idempotencyKey) await tx.idempotencyKey.create({ data: { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: idempotencyKey, payloadHash, response: JSON.parse(JSON.stringify(resolved)) as Prisma.InputJsonValue, expiresAt: idempotencyRetentionUntil() } });
      return resolved;
    });
  }
  async createRelationship(input: { sourceId: string; targetId: string; type: string }, actor: TransitionActor, idempotencyKey?: string) {
    const prisma = getPrisma();
    return prisma.$transaction(async (tx) => {
      const issues = await tx.issue.findMany({ where: { id: { in: [input.sourceId, input.targetId] }, workspaceId: actor.workspaceId }, select: { id: true, teamId: true } });
      if (issues.length !== 2) throw new KanbanError("FORBIDDEN", "Both issues must be visible in the workspace.");
      issues.forEach((issue) => assertTeamAccess(actor, actor.workspaceId, issue.teamId, "issue.write"));
      const payloadHash = createHash("sha256").update(JSON.stringify(input)).digest("hex");
      if (idempotencyKey) { const replay = await findValidIdempotencyReplay(tx, { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: idempotencyKey }); if (replay) { if (replay.payloadHash !== payloadHash) throw Object.assign(new Error("The idempotency key was already used with a different request."), { code: "CONFLICT" }); return JSON.parse(JSON.stringify(replay.response)); } }
      const relationship = await tx.issueRelationship.create({ data: { workspaceId: actor.workspaceId, sourceId: input.sourceId, targetId: input.targetId, type: input.type, createdBy: actor.userId } });
      await tx.activity.create({ data: { workspaceId: actor.workspaceId, issueId: input.sourceId, actorId: actor.userId, eventType: "issue.relationship.created", newValue: { relationshipId: relationship.id, targetId: input.targetId, type: input.type }, requestId: crypto.randomUUID() } });
      await tx.outboxEvent.create({ data: { workspaceId: actor.workspaceId, eventType: "kanban.relationship.created", aggregateType: "issue_relationship", aggregateId: relationship.id, payload: { sourceId: input.sourceId, targetId: input.targetId, type: input.type }, deduplicationKey: `relationship-created:${relationship.id}` } });
      if (idempotencyKey) await tx.idempotencyKey.create({ data: { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: idempotencyKey, payloadHash, response: JSON.parse(JSON.stringify(relationship)) as Prisma.InputJsonValue, expiresAt: idempotencyRetentionUntil() } });
      return relationship;
    });
  }
  async listNotifications(actor: TransitionActor) { return getPrisma().kanbanNotification.findMany({ where: { workspaceId: actor.workspaceId, OR: [{ recipientId: actor.userId }, { recipientId: null }, { teamId: { in: actor.role === "admin" ? undefined : actor.teamIds } }] }, orderBy: { createdAt: "desc" }, take: 100 }); }

  async listNotificationPreferences(actor: TransitionActor) {
    return getPrisma().notificationPreference.findMany({ where: { workspaceId: actor.workspaceId, userId: actor.userId }, orderBy: [{ scopeType: "asc" }, { outcome: "asc" }, { channel: "asc" }] });
  }

  async setNotificationPreference(input: unknown, actor: TransitionActor, requestId: string, idempotencyKey?: string) {
    const parsed = notificationPreferenceSchema.parse(input);
    const scopeKey = parsed.scopeType === "user" ? "user" : `${parsed.scopeType}:${parsed.scopeId}`;
    const prisma = getPrisma();
    if (parsed.scopeType === "team") {
      assertTeamAccess(actor, actor.workspaceId, parsed.scopeId!);
    } else if (parsed.scopeType === "view") {
      const view = await prisma.savedView.findFirst({ where: { id: parsed.scopeId, workspaceId: actor.workspaceId }, select: { ownerId: true, teamId: true, visibility: true } });
      if (!view) throw new KanbanError("KANBAN_POLICY_INVALID", "The saved view was not found in this workspace.");
      if (view.ownerId !== actor.userId && view.visibility === "private") throw new KanbanError("FORBIDDEN", "Private view preferences can only be changed by the view owner.");
      if (view.teamId) assertTeamAccess(actor, actor.workspaceId, view.teamId);
    }
    return prisma.$transaction(async (tx) => {
      const payloadHash = createHash("sha256").update(JSON.stringify({ parsed, scopeKey })).digest("hex");
      if (idempotencyKey) {
        const replay = await findValidIdempotencyReplay(tx, { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: idempotencyKey });
        if (replay) {
          if (replay.payloadHash !== payloadHash) throw new KanbanError("CONFLICT", "The idempotency key was already used with a different request.");
          return JSON.parse(JSON.stringify(replay.response));
        }
      }
      const existing = await tx.notificationPreference.findFirst({ where: { workspaceId: actor.workspaceId, userId: actor.userId, scopeKey, outcome: parsed.outcome, channel: parsed.channel } });
      const preference = existing
        ? await tx.notificationPreference.update({ where: { id: existing.id }, data: { enabled: parsed.enabled } })
        : await tx.notificationPreference.create({ data: { workspaceId: actor.workspaceId, userId: actor.userId, scopeType: parsed.scopeType, scopeId: parsed.scopeId, scopeKey, outcome: parsed.outcome, channel: parsed.channel, enabled: parsed.enabled } });
      await tx.activity.create({ data: { workspaceId: actor.workspaceId, actorId: actor.userId, eventType: "notification.preference.updated", newValue: { preferenceId: preference.id, scopeType: parsed.scopeType, scopeId: parsed.scopeId, outcome: parsed.outcome, channel: parsed.channel, enabled: parsed.enabled }, requestId } });
      if (idempotencyKey) await tx.idempotencyKey.create({ data: { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: idempotencyKey, payloadHash, response: JSON.parse(JSON.stringify(preference)) as Prisma.InputJsonValue, expiresAt: idempotencyRetentionUntil() } });
      return preference;
    });
  }

  async markNotificationRead(id: string, actor: TransitionActor, idempotencyKey?: string) {
    const prisma = getPrisma();
    return prisma.$transaction(async (tx) => {
      const payloadHash = createHash("sha256").update(JSON.stringify({ id })).digest("hex");
      if (idempotencyKey) {
        const replay = await findValidIdempotencyReplay(tx, { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: idempotencyKey });
        if (replay) { if (replay.payloadHash !== payloadHash) throw Object.assign(new Error("The idempotency key was already used with a different request."), { code: "CONFLICT" }); return JSON.parse(JSON.stringify(replay.response)); }
      }
      const notification = await tx.kanbanNotification.findFirst({ where: { id, workspaceId: actor.workspaceId, OR: [{ recipientId: actor.userId }, { recipientId: null }, { teamId: { in: actor.role === "admin" ? undefined : actor.teamIds } }] } });
      if (!notification) throw Object.assign(new Error("Notification was not found."), { code: "NOT_FOUND" });
      const updated = notification.readAt ? notification : await tx.kanbanNotification.update({ where: { id }, data: { readAt: new Date() } });
      if (!notification.readAt) await tx.activity.create({ data: { workspaceId: actor.workspaceId, actorId: actor.userId, eventType: "kanban.notification.read", newValue: { notificationId: id }, requestId: crypto.randomUUID() } });
      if (idempotencyKey) await tx.idempotencyKey.create({ data: { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: idempotencyKey, payloadHash, response: JSON.parse(JSON.stringify(updated)) as Prisma.InputJsonValue, expiresAt: idempotencyRetentionUntil() } });
      return updated;
    });
  }

  async transition(command: TransitionCommand, actor: TransitionActor, requestId: string, commandKey?: string) {
    const prisma = getPrisma();
    return withTransactionRetry(() => prisma.$transaction(async (tx) => {
      if (commandKey) {
        const replay = await findValidIdempotencyReplay(tx, { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: commandKey });
        if (replay) return JSON.parse(JSON.stringify(replay.response));
      }
      const previous = await tx.issueStateTransition.findUnique({ where: { workspaceId_requestId: { workspaceId: actor.workspaceId, requestId } }, include: { issue: { include: { team: { select: { workflowId: true } } } } } });
      if (previous) return { issue: mapIssue(previous.issue), idempotentReplay: true };
      await tx.$queryRaw`select id from issues where id = ${command.issueId}::uuid and workspace_id = ${actor.workspaceId}::uuid for update`;
      const row = await tx.issue.findFirst({ where: { id: command.issueId, workspaceId: actor.workspaceId }, include: { team: { select: { workflowId: true } } } });
      if (!row?.team.workflowId) throw new KanbanError("FORBIDDEN", "You do not have access to this issue.");
      const issue = mapIssue(row);
      assertTeamAccess(actor, issue.workspaceId, issue.teamId, "issue.transition");
      if (issue.version !== command.expectedVersion) throw new KanbanError("FLOW_VERSION_CONFLICT", "The issue changed after this board was loaded.", { expectedVersion: command.expectedVersion, currentVersion: issue.version });
      const transition = await tx.workflowTransition.findUnique({ where: { workflowId_fromStateId_toStateId: { workflowId: row.team.workflowId, fromStateId: issue.stateId, toStateId: command.toStateId } } });
      if (!transition && issue.stateId !== command.toStateId) throw new KanbanError("KANBAN_POLICY_INVALID", "The workflow transition is not allowed.");
      const policy = await loadPolicy(tx, row.team.workflowId);
      if (!policy) {
        const occurredAt = new Date();
        const updated = await tx.issue.update({ where: { id: row.id }, data: { stateId: command.toStateId, version: { increment: 1 }, currentStateEnteredAt: occurredAt }, include: { team: { select: { workflowId: true } } } });
        const evidence = { correlationId: requestId, requestId, actorId: actor.userId, issueId: row.id, teamId: row.teamId, workflowId: row.team.workflowId, fromStateId: row.stateId, toStateId: command.toStateId, occurredAt: occurredAt.toISOString(), legacy: true, reason: command.reason };
        await tx.issueStateTransition.create({ data: { workspaceId: row.workspaceId, issueId: row.id, flowRunId: null, fromStateId: row.stateId, toStateId: command.toStateId, actorId: actor.userId, occurredAt, reason: command.reason, expectedVersion: command.expectedVersion, requestId, dataQuality: "exact" } });
        await tx.activity.create({ data: { workspaceId: row.workspaceId, issueId: row.id, actorId: actor.userId, eventType: "issue.transitioned.legacy", oldValue: { stateId: row.stateId }, newValue: evidence, requestId } });
        await tx.auditEvent.create({ data: { workspaceId: row.workspaceId, actorId: actor.userId, action: "issue.transitioned.legacy", resourceType: "issue", resourceId: row.id, requestId, metadata: evidence } });
        await tx.outboxEvent.create({ data: { workspaceId: row.workspaceId, eventType: "kanban.issue.transitioned", aggregateType: "issue", aggregateId: row.id, payload: evidence, deduplicationKey: `transition:${requestId}` } });
        const response = { issue: mapIssue(updated), capacity: null, flowMetricDelta: flowMetricDelta({ openedFlowRun: false, delivered: false, cancelled: false }) };
        if (commandKey) await tx.idempotencyKey.create({ data: { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: commandKey, payloadHash: normalizedPayloadHash(command), response: response as unknown as Prisma.InputJsonValue, expiresAt: idempotencyRetentionUntil() } });
        return response;
      }
      validatePolicy(policy);
      const limitIds = Prisma.join(policy.limits.map((limit) => Prisma.sql`${limit.id}::uuid`));
      await tx.$executeRaw(Prisma.sql`select public.lock_kanban_limits(array[${limitIds}])`);
      const projection = await loadCapacityProjection(tx, actor.workspaceId, issue.teamId);
      const effectiveActor = { ...actor, role: effectiveTeamRole(actor, issue.teamId) ?? "member" } satisfies TransitionActor;
      const decision = evaluateTransitionFromProjection({ policy, issue, projection, toStateId: command.toStateId, actor: effectiveActor, override: command.override });
      const now = new Date(); const fromStateId = issue.stateId;
      const destination = policy.states.find((state) => state.id === command.toStateId)!;
      const commitment = policy.states.find((state) => state.id === policy.commitmentStateId)!;
      const delivery = policy.states.find((state) => state.id === policy.deliveryStateId)!;
      const destinationIsCommitted = destination.position >= commitment.position && destination.position < delivery.position;
      const classPolicy = policy.classPolicies.find((candidate) => candidate.key === issue.classOfService);
      if (classPolicy && !classPolicy.enabled) throw new KanbanError("KANBAN_POLICY_INVALID", "This class of service is disabled for the active policy.");
      if (destinationIsCommitted && classPolicy?.requiresDueDate && !issue.dueDate) throw new KanbanError("KANBAN_POLICY_INVALID", "Fixed Date work requires a due date before commitment.");
      if (destinationIsCommitted && classPolicy?.managerOnly && effectiveActor.role === "member") throw new KanbanError("FORBIDDEN", "A manager or administrator must authorize this class of service.");
      let activeFlowRunId = row.activeFlowRunId;
      let openedFlowRun = false;
      let committedAt = row.committedAt; let deliveredAt = row.deliveredAt;
      if ((!committedAt || deliveredAt) && destination.position >= commitment.position && destination.position < delivery.position) {
        const lastRun = await tx.issueFlowRun.findFirst({ where: { issueId: row.id }, orderBy: { sequence: "desc" } });
        const run = await tx.issueFlowRun.create({ data: { workspaceId: row.workspaceId, issueId: row.id, teamId: row.teamId, workflowId: policy.workflowId, policyId: policy.id, sequence: (lastRun?.sequence ?? 0) + 1, committedAt: now, isRework: Boolean(deliveredAt), classOfService: row.classOfService, dataQuality: "exact" } });
        activeFlowRunId = run.id; committedAt = now; deliveredAt = null; openedFlowRun = true;
      }
      let transitionFlowRunId = activeFlowRunId; let deliveredFlowRun = false; let cancelledFlowRun = false;
      if (destination.category !== "cancelled" && destination.position >= delivery.position && committedAt && !deliveredAt) {
        deliveredAt = now;
        if (activeFlowRunId) await tx.issueFlowRun.update({ where: { id: activeFlowRunId }, data: { deliveredAt: now, cycleTimeSeconds: Math.max(0, Math.floor((now.getTime() - committedAt.getTime()) / 1000)) } });
        activeFlowRunId = null; deliveredFlowRun = true;
      }
      if (destination.category === "cancelled" && activeFlowRunId) {
        transitionFlowRunId = activeFlowRunId;
        await tx.issueFlowRun.update({ where: { id: activeFlowRunId }, data: { cancelledAt: now, exitReason: command.reason ?? "cancelled" } });
        activeFlowRunId = null; deliveredAt = null; cancelledFlowRun = true;
      }
      const updated = await tx.issue.update({ where: { id: row.id }, data: { stateId: command.toStateId, blockedFromStateId: null, currentStateEnteredAt: now, version: { increment: 1 }, activeFlowRunId, committedAt, deliveredAt }, include: { team: { select: { workflowId: true } } } });
      transitionFlowRunId ??= activeFlowRunId;
      await tx.issueStateTransition.create({ data: { workspaceId: row.workspaceId, issueId: row.id, flowRunId: transitionFlowRunId, fromStateId, toStateId: command.toStateId, actorId: actor.userId, occurredAt: now, reason: command.reason ?? command.override?.reason, expectedVersion: command.expectedVersion, requestId, wipOverride: decision.overrideApplied, dataQuality: "exact" } });
      const auditPayload = { correlationId: requestId, requestId, actorId: actor.userId, issueId: row.id, teamId: row.teamId, workflowId: policy.workflowId, policyId: policy.id, policyVersion: policy.version, fromStateId, toStateId: command.toStateId, occurredAt: now.toISOString(), openedFlowRun, delivered: deliveredFlowRun, cancelled: cancelledFlowRun, observedViolation: decision.observedViolation, overrideApplied: decision.overrideApplied, limitIds: decision.violatedLimits.map((limit) => limit.id), reason: command.reason ?? command.override?.reason };
      const auditJson = JSON.parse(JSON.stringify(auditPayload)) as Prisma.InputJsonValue;
      await tx.activity.create({ data: { workspaceId: row.workspaceId, issueId: row.id, actorId: actor.userId, eventType: decision.overrideApplied ? "kanban.wip.override" : "kanban.issue.transitioned", oldValue: { stateId: fromStateId }, newValue: auditJson, requestId } });
      await tx.auditEvent.create({ data: { workspaceId: row.workspaceId, actorId: actor.userId, action: decision.overrideApplied ? "kanban.wip.override" : "kanban.issue.transitioned", resourceType: "issue", resourceId: row.id, requestId, metadata: auditJson } });
      if (decision.overrideApplied && command.override) await tx.wipLimitOverride.createMany({ data: decision.violatedLimits.map((limit) => ({ workspaceId: row.workspaceId, limitId: limit.id, issueId: row.id, actorId: actor.userId, reason: command.override!.reason })) });
      if (command.replenishment) await tx.replenishmentDecision.create({ data: { workspaceId: actor.workspaceId, teamId: row.teamId, workflowId: row.team.workflowId, issueId: row.id, decision: "selected", rank: command.replenishment.rank, reason: "Selected by governed pull ordering.", actorId: actor.userId } });
      await tx.outboxEvent.create({ data: { workspaceId: row.workspaceId, eventType: "kanban.issue.transitioned", aggregateType: "issue", aggregateId: row.id, payload: auditJson, deduplicationKey: `transition:${requestId}` } });
      console.info(JSON.stringify({ event: "kanban_transition", request_id: requestId, workspace_id: row.workspaceId, team_id: row.teamId, workflow_id: policy.workflowId, issue_id: row.id, policy_version: policy.version, outcome: "accepted", override_actor_id: decision.overrideApplied ? actor.userId : undefined }));
      const response = { issue: mapIssue(updated), decision, capacity: decision.capacity, flowMetricDelta: flowMetricDelta({ openedFlowRun, delivered: deliveredFlowRun, cancelled: cancelledFlowRun }) };
      if (commandKey) await tx.idempotencyKey.create({ data: { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: commandKey, payloadHash: normalizedPayloadHash(command), response: response as unknown as Prisma.InputJsonValue, expiresAt: idempotencyRetentionUntil() } });
      return response;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }), "kanban.transition");
  }

  async transitionLegacy(command: TransitionCommand, actor: TransitionActor, requestId: string, commandKey?: string) {
    return getPrisma().$transaction(async (tx) => {
      if (commandKey) {
        const replay = await findValidIdempotencyReplay(tx, { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: commandKey });
        if (replay) return JSON.parse(JSON.stringify(replay.response));
      }
      const previous = await tx.issueStateTransition.findUnique({ where: { workspaceId_requestId: { workspaceId: actor.workspaceId, requestId } }, include: { issue: { include: { team: { select: { workflowId: true } } } } } });
      if (previous) return { issue: mapIssue(previous.issue), idempotentReplay: true };
      await tx.$queryRaw`select id from issues where id = ${command.issueId}::uuid and workspace_id = ${actor.workspaceId}::uuid for update`;
      const row = await tx.issue.findFirst({ where: { id: command.issueId, workspaceId: actor.workspaceId }, include: { team: { select: { workflowId: true } } } });
      if (!row?.team.workflowId) throw new KanbanError("FORBIDDEN", "You do not have access to this issue.");
      assertTeamAccess(actor, row.workspaceId, row.teamId, "issue.transition");
      if (row.version !== command.expectedVersion) throw new KanbanError("FLOW_VERSION_CONFLICT", "The issue changed after this request was prepared.");
      const allowed = await tx.workflowTransition.findUnique({ where: { workflowId_fromStateId_toStateId: { workflowId: row.team.workflowId, fromStateId: row.stateId, toStateId: command.toStateId } } }); if (!allowed && row.stateId !== command.toStateId) throw new KanbanError("KANBAN_POLICY_INVALID", "The workflow transition is not allowed.");
      const occurredAt = new Date();
      const updated = await tx.issue.update({ where: { id: row.id }, data: { stateId: command.toStateId, version: { increment: 1 }, currentStateEnteredAt: occurredAt }, include: { team: { select: { workflowId: true } } } });
      const evidence = { correlationId: requestId, requestId, actorId: actor.userId, issueId: row.id, teamId: row.teamId, workflowId: row.team.workflowId, fromStateId: row.stateId, toStateId: command.toStateId, occurredAt: occurredAt.toISOString(), legacy: true, reason: command.reason };
      await tx.issueStateTransition.create({ data: { workspaceId: row.workspaceId, issueId: row.id, flowRunId: null, fromStateId: row.stateId, toStateId: command.toStateId, actorId: actor.userId, occurredAt, reason: command.reason, expectedVersion: command.expectedVersion, requestId, dataQuality: "exact" } });
      await tx.activity.create({ data: { workspaceId: row.workspaceId, issueId: row.id, actorId: actor.userId, eventType: "issue.transitioned.legacy", oldValue: { stateId: row.stateId }, newValue: evidence, requestId } });
      await tx.auditEvent.create({ data: { workspaceId: row.workspaceId, actorId: actor.userId, action: "issue.transitioned.legacy", resourceType: "issue", resourceId: row.id, requestId, metadata: evidence } });
      await tx.outboxEvent.create({ data: { workspaceId: row.workspaceId, eventType: "kanban.issue.transitioned", aggregateType: "issue", aggregateId: row.id, payload: evidence, deduplicationKey: `transition:${requestId}` } });
      const response = { issue: mapIssue(updated), capacity: null, flowMetricDelta: flowMetricDelta({ openedFlowRun: false, delivered: false, cancelled: false }) };
      if (commandKey) await tx.idempotencyKey.create({ data: { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: commandKey, payloadHash: normalizedPayloadHash(command), response: response as unknown as Prisma.InputJsonValue, expiresAt: idempotencyRetentionUntil() } });
      return response;
    });
  }
}
