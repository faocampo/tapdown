import { Prisma, type PrismaClient } from "@/generated/prisma/client";
import { getPrisma } from "@/lib/db";
import { runWithDbRequestContext } from "@/lib/db-context";
import { processJob, type Job, type JobContext } from "./index";
import { bucketDate } from "@/modules/kanban/domain/metrics";
import { sanitizeWorkerDiagnostic } from "./diagnostics";

export interface ClaimedEvent {
  id: string;
  workspace_id: string;
  event_type: string;
  aggregate_id: string;
  payload: unknown;
  attempts: number;
  lease_owner: string | null;
}

export type OutboxPollOptions = {
  batchSize?: number;
  concurrency?: number;
  leaseSeconds?: number;
  maxAttempts?: number;
  prisma?: PrismaClient;
  logger?: (payload: Record<string, unknown>) => void;
};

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
  try {
    await prisma.$transaction(async (tx) => {
      const issue = await tx.issue.findUnique({ where: { id: event.aggregate_id }, include: { workspace: { select: { timezone: true } }, team: { select: { id: true, workflowId: true } } } });
      if (!issue?.team.workflowId) return;
      const policy = await tx.kanbanPolicy.findFirst({ where: { workspaceId: issue.workspaceId, workflowId: issue.team.workflowId, status: { in: ["observing", "enforced"] } }, orderBy: { version: "desc" } });
      if (!policy) return;
      await tx.workerCheckpoint.create({ data: { workspaceId: issue.workspaceId, key: `outbox:${event.id}`, cursor: { eventId: event.id, workerJobId: event.id, eventType: event.event_type, correlationId: correlation.correlationId, requestId: correlation.requestId, actorId: correlation.actorId, aggregateId: correlation.aggregateId } } });
      await projectMetricSnapshots(tx, { workspaceId: issue.workspaceId, teamId: issue.team.id, workflowId: issue.team.workflowId, stateId: issue.stateId, classOfService: issue.classOfService as MetricClass, timezone: issue.workspace.timezone }, issue.createdAt, { arrivals: true });
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return;
    throw error;
  }
}

export function retryAtForAttempt(attempt: number, maximumAttempts: number, now = Date.now()) {
  if (attempt >= maximumAttempts) return undefined;
  return new Date(now + Math.min(300_000, 1_000 * 2 ** Math.max(0, attempt)));
}

export async function completeOutboxClaim(prisma: PrismaClient, eventId: string, leaseOwner: string) {
  const result = await prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    update public.outbox_events
    set status = 'completed',
        processed_at = now(),
        leased_until = null,
        lease_owner = null
    where id = ${eventId}::uuid
      and status = 'processing'
      and lease_owner = ${leaseOwner}
      and leased_until > now()
    returning id::text
  `);
  return result.length === 1;
}

export async function failOutboxClaim(prisma: PrismaClient, eventId: string, leaseOwner: string, error: unknown, retryAt?: Date) {
  const status = retryAt ? "pending" as const : "dead_letter" as const;
  const diagnostic = sanitizeWorkerDiagnostic(error);
  const result = await prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    update public.outbox_events
    set status = ${status},
        last_error = ${diagnostic},
        available_at = ${retryAt ?? new Date()},
        leased_until = null,
        lease_owner = null
    where id = ${eventId}::uuid
      and status = 'processing'
      and lease_owner = ${leaseOwner}
      and leased_until > now()
    returning id::text
  `);
  return { status, updated: result.length === 1 };
}

export async function processWithConcurrency<T>(items: readonly T[], concurrency: number, operation: (item: T, index: number) => Promise<void>) {
  let nextIndex = 0;
  const failures: unknown[] = [];
  const runner = async () => {
    while (nextIndex < items.length) {
      const index = nextIndex;
      nextIndex += 1;
      try {
        await operation(items[index]!, index);
      } catch (error) {
        failures.push(error);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(Math.max(1, concurrency), items.length) }, () => runner()));
  if (failures.length) throw new AggregateError(failures, "One or more outbox operations failed.");
}

async function processClaimedEvent(event: ClaimedEvent, input: { workerId: string; maximumAttempts: number; prisma: PrismaClient; logger: (payload: Record<string, unknown>) => void }) {
  const { workerId, maximumAttempts, prisma } = input;
  const correlation = correlationContextForEvent(event);
  const log = (payload: Record<string, unknown>) => input.logger({ ...payload, worker_id: workerId, correlation_id: correlation.correlationId, request_id: correlation.requestId, actor_id: correlation.actorId, workspace_id: correlation.workspaceId, aggregate_id: correlation.aggregateId, outbox_event_id: correlation.outboxEventId });
  if (event.lease_owner !== workerId) {
    log({ event: "outbox_lease_owner_mismatch", claimed_owner: event.lease_owner });
    return;
  }
  await runWithDbRequestContext({ workspaceId: event.workspace_id }, async () => {
    // Worker claims are set from the server-owned outbox row, never from a
    // browser payload. AsyncLocalStorage isolates the workspace for concurrent jobs.
    const correlation = correlationContextForEvent(event);
    const log = (payload: Record<string, unknown>) => input.logger({ ...payload, worker_id: workerId, correlation_id: correlation.correlationId, request_id: correlation.requestId, actor_id: correlation.actorId, workspace_id: correlation.workspaceId, aggregate_id: correlation.aggregateId, outbox_event_id: correlation.outboxEventId });
    const context: JobContext = {
      log,
      maxAttempts: maximumAttempts,
      markCompleted: async (id) => {
        const completed = await completeOutboxClaim(prisma, id, workerId);
        log({ event: completed ? "outbox_completed" : "outbox_completion_fenced", worker_job_id: id });
      },
      markFailed: async (id, error, retryAt) => {
        const result = await failOutboxClaim(prisma, id, workerId, error, retryAt);
        log({ event: result.updated ? "outbox_failed" : "outbox_failure_fenced", worker_job_id: id, outcome: result.status });
      },
      enqueue: async (job) => { await prisma.outboxEvent.upsert({ where: { deduplicationKey: job.id }, update: {}, create: { workspaceId: job.workspaceId, eventType: job.type, aggregateType: "worker_job", aggregateId: job.id, payload: JSON.parse(JSON.stringify(job.payload)) as Prisma.InputJsonValue, deduplicationKey: job.id } }); },
    };
    try {
      if (event.event_type === "kanban.issue.transitioned") await projectKanbanTransition(event);
      if (event.event_type === "issue.created") await projectIssueArrival(event);
      await processJob({ id: event.id, type: event.event_type, attempt: event.attempts, workspaceId: event.workspace_id, payload: event.payload } satisfies Job, context);
    } catch (error) {
      await context.markFailed(event.id, sanitizeWorkerDiagnostic(error), retryAtForAttempt(event.attempts, maximumAttempts));
    }
  });
}

export async function pollOutboxOnce(workerId: string, options: OutboxPollOptions = {}) {
  const prisma = options.prisma ?? getPrisma();
  const batchSize = Math.max(1, Math.min(options.batchSize ?? 50, 500));
  const concurrency = Math.max(1, Math.min(options.concurrency ?? 5, 50));
  const leaseSeconds = Math.max(5, Math.min(options.leaseSeconds ?? 60, 900));
  const maxAttempts = Math.max(1, Math.min(options.maxAttempts ?? 8, 100));
  const logger = options.logger ?? ((payload: Record<string, unknown>) => console.info(JSON.stringify(payload)));
  const events = await prisma.$queryRaw<ClaimedEvent[]>(Prisma.sql`select * from public.claim_outbox_events(${workerId}, ${batchSize}, ${leaseSeconds}, ${maxAttempts})`);
  await processWithConcurrency(events, concurrency, (event) => processClaimedEvent(event, { workerId, maximumAttempts: maxAttempts, prisma, logger }));
  return events.length;
}
