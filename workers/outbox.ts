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
  const issue = await prisma.issue.findUnique({ where: { id: event.aggregate_id }, include: { workspace: { select: { timezone: true } }, team: { select: { workflowId: true } }, state: { select: { id: true } } } });
  if (!issue?.team.workflowId) return;
  const policy = await prisma.kanbanPolicy.findFirst({ where: { workflowId: issue.team.workflowId, status: { in: ["observing", "enforced"] } }, orderBy: { version: "desc" } });
  if (!policy) return;
  const payload = event.payload as { toStateId?: string };
  const reportingDate = new Date(`${bucketDate(new Date(), issue.workspace.timezone)}T00:00:00.000Z`);
  const [wip, blocked] = await Promise.all([
    prisma.issue.count({ where: { teamId: issue.teamId, committedAt: { not: null }, deliveredAt: null, archivedAt: null } }),
    prisma.issueBlock.count({ where: { workspaceId: issue.workspaceId, issueId: issue.id, resolvedAt: null } }),
  ]);
  await prisma.kanbanMetricDaily.upsert({
    where: { workspaceId_teamId_workflowId_reportingDate_stateId_classOfService: { workspaceId: issue.workspaceId, teamId: issue.teamId, workflowId: issue.team.workflowId, reportingDate, stateId: issue.stateId, classOfService: issue.classOfService } },
    update: { endOfDayWip: wip, commitments: { increment: payload.toStateId === policy.commitmentStateId ? 1 : 0 }, deliveries: { increment: payload.toStateId === policy.deliveryStateId ? 1 : 0 }, blockedItems: blocked },
    create: { workspaceId: issue.workspaceId, teamId: issue.teamId, workflowId: issue.team.workflowId, reportingDate, stateId: issue.stateId, classOfService: issue.classOfService, endOfDayWip: wip, commitments: payload.toStateId === policy.commitmentStateId ? 1 : 0, deliveries: payload.toStateId === policy.deliveryStateId ? 1 : 0, blockedItems: blocked },
  });
  if (issue.deliveredAt) await prisma.forecastCache.deleteMany({ where: { workspaceId: issue.workspaceId, teamId: issue.teamId, workflowId: issue.team.workflowId } });
  if (issue.committedAt && !issue.deliveredAt) {
    const sle = await prisma.kanbanSle.findFirst({ where: { policyId: policy.id, OR: [{ classOfService: issue.classOfService }, { classOfService: null }] }, orderBy: { classOfService: "desc" } });
    if (sle) {
      const progress = (Date.now() - issue.committedAt.getTime()) / 1000 / sle.targetSeconds;
      const status = progress >= 1 ? "breached" : progress >= .7 ? "warning" : null;
      if (status) await prisma.kanbanNotification.upsert({ where: { deduplicationKey: `sle:${issue.id}:${policy.version}:${status}` }, update: {}, create: { workspaceId: issue.workspaceId, teamId: issue.teamId, issueId: issue.id, type: `sle_${status}`, title: `${issue.identifier} is ${status === "breached" ? "past" : "approaching"} its SLE`, body: `${Math.round(progress * 100)}% of the ${sle.targetProbability}% in ${Math.round(sle.targetSeconds / 86_400)} days expectation has elapsed.`, actionUrl: `/w/curve/issues?selected=${issue.id}`, deduplicationKey: `sle:${issue.id}:${policy.version}:${status}` } });
    }
  }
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
    if (event.event_type === "kanban.issue.transitioned") await projectKanbanTransition(event);
    await processJob({ id: event.id, type: event.event_type, attempt: event.attempts, workspaceId: event.workspace_id, payload: event.payload } satisfies Job, context);
  }
  return events.length;
}
