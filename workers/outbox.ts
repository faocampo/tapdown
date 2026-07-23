import { Prisma } from "@/generated/prisma/client";
import { getPrisma } from "@/lib/db";
import { setDbRequestContext } from "@/lib/db-context";
import { processJob, type Job, type JobContext } from "./index";
import { bucketDate } from "@/modules/kanban/domain/metrics";

export interface ClaimedEvent {
  id: string;
  workspace_id: string;
  event_type: string;
  aggregate_id: string;
  payload: unknown;
  attempts: number;
}

type CorrelationPayload = { correlationId?: unknown; requestId?: unknown; actorId?: unknown; teamId?: unknown; workflowId?: unknown };
type CorrelationContext = { correlationId?: string; requestId?: string; actorId?: string; teamId?: string; workflowId?: string; outboxEventId: string; aggregateId: string; workspaceId: string };

function boundedIdentifier(value: unknown) {
  return typeof value === "string" && /^[a-zA-Z0-9_.:-]{1,128}$/.test(value) ? value : undefined;
}

/** Builds log/checkpoint context from the durable event; workspace and aggregate IDs are never read from the payload. */
export function correlationContextForEvent(event: ClaimedEvent): CorrelationContext {
  const payload = event.payload && typeof event.payload === "object" && !Array.isArray(event.payload) ? event.payload as CorrelationPayload : {};
  const correlationId = boundedIdentifier(payload.correlationId) ?? boundedIdentifier(payload.requestId);
  return {
    correlationId,
    requestId: boundedIdentifier(payload.requestId),
    actorId: boundedIdentifier(payload.actorId),
    teamId: boundedIdentifier(payload.teamId),
    workflowId: boundedIdentifier(payload.workflowId),
    outboxEventId: event.id,
    aggregateId: event.aggregate_id,
    workspaceId: event.workspace_id,
  };
}

type MetricClass = "standard" | "fixed_date" | "expedite" | "intangible";
type MetricIssue = { workspaceId: string; teamId: string; workflowId: string; stateId: string; classOfService: MetricClass; timezone: string };

async function projectMetricSnapshots(tx: Prisma.TransactionClient, issue: MetricIssue, occurredAt: Date, event: { arrivals?: boolean; openedFlowRun?: boolean; delivered?: boolean; cancelled?: boolean }) {
  const reportingDate = new Date(`${bucketDate(occurredAt, issue.timezone)}T00:00:00.000Z`);
  const [wipGroups, blockedRows, blockedSeconds] = await Promise.all([
    tx.issue.groupBy({ by: ["stateId", "classOfService"], where: { teamId: issue.teamId, committedAt: { not: null }, deliveredAt: null, archivedAt: null }, _count: { _all: true } }),
    tx.issueBlock.findMany({ where: { workspaceId: issue.workspaceId, resolvedAt: null, issue: { teamId: issue.teamId, archivedAt: null } }, select: { issue: { select: { stateId: true, classOfService: true } } } }),
    tx.issueFlowRun.aggregate({ where: { teamId: issue.teamId }, _sum: { blockedTimeSeconds: true } }),
  ]);
  const blockedByDimension = new Map<string, number>();
  for (const row of blockedRows) { const key = `${row.issue.stateId}:${row.issue.classOfService}`; blockedByDimension.set(key, (blockedByDimension.get(key) ?? 0) + 1); }
  const eventKey = `${issue.stateId}:${issue.classOfService}`;
  const snapshots = new Map<string, { stateId: string; classOfService: MetricClass; wip: number; blockedItems: number }>();
  for (const group of wipGroups) { const classOfService = group.classOfService as MetricClass; const key = `${group.stateId}:${classOfService}`; snapshots.set(key, { stateId: group.stateId, classOfService, wip: group._count._all, blockedItems: blockedByDimension.get(key) ?? 0 }); }
  if (!snapshots.has(eventKey)) snapshots.set(eventKey, { stateId: issue.stateId, classOfService: issue.classOfService, wip: 0, blockedItems: blockedByDimension.get(eventKey) ?? 0 });
  for (const [key, snapshot] of snapshots) {
    const isEventDimension = key === eventKey;
    const counters = { arrivals: isEventDimension && event.arrivals ? 1 : 0, commitments: isEventDimension && event.openedFlowRun ? 1 : 0, deliveries: isEventDimension && event.delivered ? 1 : 0, cancellations: isEventDimension && event.cancelled ? 1 : 0 };
    await tx.kanbanMetricDaily.upsert({
      where: { workspaceId_teamId_workflowId_reportingDate_stateId_classOfService: { workspaceId: issue.workspaceId, teamId: issue.teamId, workflowId: issue.workflowId, reportingDate, stateId: snapshot.stateId, classOfService: snapshot.classOfService } },
      update: { endOfDayWip: snapshot.wip, arrivals: { increment: counters.arrivals }, commitments: { increment: counters.commitments }, deliveries: { increment: counters.deliveries }, cancellations: { increment: counters.cancellations }, blockedItems: snapshot.blockedItems, accumulatedBlockedSeconds: blockedSeconds._sum.blockedTimeSeconds ?? 0, lastObservedAt: occurredAt },
      create: { workspaceId: issue.workspaceId, teamId: issue.teamId, workflowId: issue.workflowId, reportingDate, stateId: snapshot.stateId, classOfService: snapshot.classOfService, endOfDayWip: snapshot.wip, arrivals: counters.arrivals, commitments: counters.commitments, deliveries: counters.deliveries, cancellations: counters.cancellations, blockedItems: snapshot.blockedItems, accumulatedBlockedSeconds: blockedSeconds._sum.blockedTimeSeconds ?? 0, lastObservedAt: occurredAt },
    });
  }
}

async function projectKanbanTransition(event: ClaimedEvent) {
  const prisma = getPrisma();
  const correlation = correlationContextForEvent(event);
  try {
    await prisma.$transaction(async (tx) => {
      const issue = await tx.issue.findUnique({ where: { id: event.aggregate_id }, include: { workspace: { select: { timezone: true } }, team: { select: { workflowId: true } } } });
      if (!issue?.team.workflowId) return;
      const policy = await tx.kanbanPolicy.findFirst({ where: { workflowId: issue.team.workflowId, status: { in: ["observing", "enforced"] } }, orderBy: { version: "desc" } });
      if (!policy) return;
      // The checkpoint and every projection write share one transaction. A retry after a
      // worker crash therefore either replays nothing or replays the complete projection.
      await tx.workerCheckpoint.create({ data: { workspaceId: issue.workspaceId, key: `outbox:${event.id}`, cursor: { eventId: event.id, workerJobId: event.id, eventType: event.event_type, correlationId: correlation.correlationId, requestId: correlation.requestId, actorId: correlation.actorId, aggregateId: correlation.aggregateId } } });
      const payload = event.payload as { occurredAt?: string; openedFlowRun?: boolean; delivered?: boolean; cancelled?: boolean };
      const occurredAt = payload.occurredAt ? new Date(payload.occurredAt) : new Date();
      await projectMetricSnapshots(tx, { workspaceId: issue.workspaceId, teamId: issue.teamId, workflowId: issue.team.workflowId, stateId: issue.stateId, classOfService: issue.classOfService as MetricClass, timezone: issue.workspace.timezone }, occurredAt, payload);
      if (payload.delivered) await tx.forecastCache.deleteMany({ where: { workspaceId: issue.workspaceId, teamId: issue.teamId, workflowId: issue.team.workflowId } });
      if (issue.committedAt && !issue.deliveredAt) {
        const sle = await tx.kanbanSle.findFirst({ where: { policyId: policy.id, OR: [{ classOfService: issue.classOfService }, { classOfService: null }] }, orderBy: { classOfService: "desc" } });
        if (sle) {
          const progress = (Date.now() - issue.committedAt.getTime()) / 1000 / sle.targetSeconds;
          const status = progress >= 1 ? "breached" : progress >= .7 ? "warning" : null;
          if (status) await tx.kanbanNotification.upsert({ where: { deduplicationKey: `sle:${issue.id}:${policy.version}:${status}` }, update: { correlationId: correlation.correlationId }, create: { workspaceId: issue.workspaceId, teamId: issue.teamId, issueId: issue.id, correlationId: correlation.correlationId, type: `sle_${status}`, title: `${issue.identifier} is ${status === "breached" ? "past" : "approaching"} its SLE`, body: `${Math.round(progress * 100)}% of the ${sle.targetProbability}% in ${Math.round(sle.targetSeconds / 86_400)} days expectation has elapsed.`, actionUrl: `/w/curve/issues?selected=${issue.id}`, deduplicationKey: `sle:${issue.id}:${policy.version}:${status}` } });
        }
      }
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return;
    throw error;
  }
}

async function projectIssueArrival(event: ClaimedEvent) {
  const prisma = getPrisma();
  const correlation = correlationContextForEvent(event);
  await prisma.$transaction(async (tx) => {
    const issue = await tx.issue.findUnique({ where: { id: event.aggregate_id }, include: { workspace: { select: { timezone: true } }, team: { select: { id: true, workflowId: true } } } });
    if (!issue?.team.workflowId) return;
    const policy = await tx.kanbanPolicy.findFirst({ where: { workspaceId: issue.workspaceId, workflowId: issue.team.workflowId, status: { in: ["observing", "enforced"] } }, orderBy: { version: "desc" } });
    if (!policy) return;
    await tx.workerCheckpoint.create({ data: { workspaceId: issue.workspaceId, key: `outbox:${event.id}`, cursor: { eventId: event.id, workerJobId: event.id, eventType: event.event_type, correlationId: correlation.correlationId, requestId: correlation.requestId, actorId: correlation.actorId, aggregateId: correlation.aggregateId } } });
    await projectMetricSnapshots(tx, { workspaceId: issue.workspaceId, teamId: issue.team.id, workflowId: issue.team.workflowId, stateId: issue.stateId, classOfService: issue.classOfService as MetricClass, timezone: issue.workspace.timezone }, issue.createdAt, { arrivals: true });
  });
}

export async function pollOutboxOnce(workerId: string, batchSize = 50) {
  const prisma = getPrisma();
  const events = await prisma.$queryRaw<ClaimedEvent[]>(Prisma.sql`select * from public.claim_outbox_events(${workerId}, ${batchSize}, 30)`);
  for (const event of events) {
    // Worker claims are set from the server-owned outbox row, never from a
    // browser payload. The workspace claim is retained for the full job and
    // cleared by the pooled connection wrapper after each transaction.
    setDbRequestContext({ workspaceId: event.workspace_id });
    const correlation = correlationContextForEvent(event);
    const log = (payload: Record<string, unknown>) => console.info(JSON.stringify({ ...payload, worker_id: workerId, correlation_id: correlation.correlationId, request_id: correlation.requestId, actor_id: correlation.actorId, workspace_id: correlation.workspaceId, aggregate_id: correlation.aggregateId, outbox_event_id: correlation.outboxEventId }));
    const context: JobContext = {
      log,
      markCompleted: async (id) => { await prisma.outboxEvent.update({ where: { id }, data: { status: "completed", processedAt: new Date(), leasedUntil: null } }); log({ event: "outbox_completed", worker_job_id: id }); },
      markFailed: async (id, error, retryAt) => {
        const current = await prisma.outboxEvent.findUnique({ where: { id }, select: { attempts: true } });
        const status = !retryAt || (current?.attempts ?? 0) >= 8 ? "dead_letter" : "pending";
        await prisma.outboxEvent.update({ where: { id }, data: { status, lastError: error.slice(0, 4_000), availableAt: retryAt ?? new Date(), leasedUntil: null } });
        log({ event: "outbox_failed", worker_job_id: id, outcome: status });
      },
      enqueue: async (job) => { await prisma.outboxEvent.upsert({ where: { deduplicationKey: job.id }, update: {}, create: { workspaceId: job.workspaceId, eventType: job.type, aggregateType: "worker_job", aggregateId: job.id, payload: JSON.parse(JSON.stringify(job.payload)) as Prisma.InputJsonValue, deduplicationKey: job.id } }); },
    };
    try {
      if (event.event_type === "kanban.issue.transitioned") await projectKanbanTransition(event);
      if (event.event_type === "issue.created") await projectIssueArrival(event);
      await processJob({ id: event.id, type: event.event_type, attempt: event.attempts, workspaceId: event.workspace_id, payload: event.payload } satisfies Job, context);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unknown projection error";
      const retryAt = event.attempts < 8 ? new Date(Date.now() + Math.min(300_000, 1_000 * 2 ** event.attempts)) : undefined;
      await context.markFailed(event.id, message, retryAt);
    }
  }
  return events.length;
}
