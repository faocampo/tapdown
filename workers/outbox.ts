import { Prisma } from "@/generated/prisma/client";
import { getPrisma } from "@/lib/db";
import { processJob, type Job, type JobContext } from "./index";
import { bucketDate } from "@/modules/kanban/domain/metrics";

interface ClaimedEvent {
  id: string;
  workspace_id: string;
  event_type: string;
  aggregate_id: string;
  payload: unknown;
  attempts: number;
}

async function projectKanbanTransition(event: ClaimedEvent) {
  const prisma = getPrisma();
  try {
    await prisma.$transaction(async (tx) => {
      const issue = await tx.issue.findUnique({ where: { id: event.aggregate_id }, include: { workspace: { select: { timezone: true } }, team: { select: { workflowId: true } } } });
      if (!issue?.team.workflowId) return;
      const policy = await tx.kanbanPolicy.findFirst({ where: { workflowId: issue.team.workflowId, status: { in: ["observing", "enforced"] } }, orderBy: { version: "desc" } });
      if (!policy) return;
      // The checkpoint and every projection write share one transaction. A retry after a
      // worker crash therefore either replays nothing or replays the complete projection.
      await tx.workerCheckpoint.create({ data: { workspaceId: issue.workspaceId, key: `outbox:${event.id}`, cursor: { eventId: event.id, eventType: event.event_type } } });
      const payload = event.payload as { occurredAt?: string; openedFlowRun?: boolean; delivered?: boolean; cancelled?: boolean };
      const occurredAt = payload.occurredAt ? new Date(payload.occurredAt) : new Date();
      const reportingDate = new Date(`${bucketDate(occurredAt, issue.workspace.timezone)}T00:00:00.000Z`);
      const [wip, blockedItems, blockedSeconds] = await Promise.all([
        tx.issue.count({ where: { teamId: issue.teamId, committedAt: { not: null }, deliveredAt: null, archivedAt: null } }),
        tx.issueBlock.count({ where: { workspaceId: issue.workspaceId, issue: { teamId: issue.teamId }, resolvedAt: null } }),
        tx.issueFlowRun.aggregate({ where: { teamId: issue.teamId }, _sum: { blockedTimeSeconds: true } }),
      ]);
      await tx.kanbanMetricDaily.upsert({
        where: { workspaceId_teamId_workflowId_reportingDate_stateId_classOfService: { workspaceId: issue.workspaceId, teamId: issue.teamId, workflowId: issue.team.workflowId, reportingDate, stateId: issue.stateId, classOfService: issue.classOfService } },
        update: { endOfDayWip: wip, commitments: { increment: payload.openedFlowRun ? 1 : 0 }, deliveries: { increment: payload.delivered ? 1 : 0 }, cancellations: { increment: payload.cancelled ? 1 : 0 }, blockedItems, accumulatedBlockedSeconds: blockedSeconds._sum.blockedTimeSeconds ?? 0, lastObservedAt: occurredAt },
        create: { workspaceId: issue.workspaceId, teamId: issue.teamId, workflowId: issue.team.workflowId, reportingDate, stateId: issue.stateId, classOfService: issue.classOfService, endOfDayWip: wip, commitments: payload.openedFlowRun ? 1 : 0, deliveries: payload.delivered ? 1 : 0, cancellations: payload.cancelled ? 1 : 0, blockedItems, accumulatedBlockedSeconds: blockedSeconds._sum.blockedTimeSeconds ?? 0, lastObservedAt: occurredAt },
      });
      if (payload.delivered) await tx.forecastCache.deleteMany({ where: { workspaceId: issue.workspaceId, teamId: issue.teamId, workflowId: issue.team.workflowId } });
      if (issue.committedAt && !issue.deliveredAt) {
        const sle = await tx.kanbanSle.findFirst({ where: { policyId: policy.id, OR: [{ classOfService: issue.classOfService }, { classOfService: null }] }, orderBy: { classOfService: "desc" } });
        if (sle) {
          const progress = (Date.now() - issue.committedAt.getTime()) / 1000 / sle.targetSeconds;
          const status = progress >= 1 ? "breached" : progress >= .7 ? "warning" : null;
          if (status) await tx.kanbanNotification.upsert({ where: { deduplicationKey: `sle:${issue.id}:${policy.version}:${status}` }, update: {}, create: { workspaceId: issue.workspaceId, teamId: issue.teamId, issueId: issue.id, type: `sle_${status}`, title: `${issue.identifier} is ${status === "breached" ? "past" : "approaching"} its SLE`, body: `${Math.round(progress * 100)}% of the ${sle.targetProbability}% in ${Math.round(sle.targetSeconds / 86_400)} days expectation has elapsed.`, actionUrl: `/w/curve/issues?selected=${issue.id}`, deduplicationKey: `sle:${issue.id}:${policy.version}:${status}` } });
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
  await prisma.$transaction(async (tx) => {
    const issue = await tx.issue.findUnique({ where: { id: event.aggregate_id }, include: { workspace: { select: { timezone: true } }, team: { select: { id: true, workflowId: true } } } });
    if (!issue?.team.workflowId) return;
    const policy = await tx.kanbanPolicy.findFirst({ where: { workspaceId: issue.workspaceId, workflowId: issue.team.workflowId, status: { in: ["observing", "enforced"] } }, orderBy: { version: "desc" } });
    if (!policy) return;
    await tx.workerCheckpoint.create({ data: { workspaceId: issue.workspaceId, key: `outbox:${event.id}`, cursor: { eventId: event.id, eventType: event.event_type } } });
    const reportingDate = new Date(`${bucketDate(issue.createdAt, issue.workspace.timezone)}T00:00:00.000Z`);
    const wip = await tx.issue.count({ where: { teamId: issue.team.id, committedAt: { not: null }, deliveredAt: null, archivedAt: null } });
    await tx.kanbanMetricDaily.upsert({
      where: { workspaceId_teamId_workflowId_reportingDate_stateId_classOfService: { workspaceId: issue.workspaceId, teamId: issue.team.id, workflowId: issue.team.workflowId, reportingDate, stateId: issue.stateId, classOfService: issue.classOfService } },
      update: { arrivals: { increment: 1 }, endOfDayWip: wip, lastObservedAt: issue.createdAt },
      create: { workspaceId: issue.workspaceId, teamId: issue.team.id, workflowId: issue.team.workflowId, reportingDate, stateId: issue.stateId, classOfService: issue.classOfService, arrivals: 1, endOfDayWip: wip, lastObservedAt: issue.createdAt },
    });
  });
}

export async function pollOutboxOnce(workerId: string, batchSize = 50) {
  const prisma = getPrisma();
  const events = await prisma.$queryRaw<ClaimedEvent[]>(Prisma.sql`select * from public.claim_outbox_events(${workerId}, ${batchSize}, 30)`);
  for (const event of events) {
    const context: JobContext = {
      log: (payload) => console.info(JSON.stringify({ ...payload, worker_id: workerId })),
      markCompleted: async (id) => { await prisma.outboxEvent.update({ where: { id }, data: { status: "completed", processedAt: new Date(), leasedUntil: null } }); },
      markFailed: async (id, error, retryAt) => {
        const current = await prisma.outboxEvent.findUnique({ where: { id }, select: { attempts: true } });
        await prisma.outboxEvent.update({ where: { id }, data: { status: !retryAt || (current?.attempts ?? 0) >= 8 ? "dead_letter" : "pending", lastError: error.slice(0, 4_000), availableAt: retryAt ?? new Date(), leasedUntil: null } });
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
