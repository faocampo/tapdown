import { Prisma } from "@/generated/prisma/client";
import { getPrisma } from "@/lib/db";
import { rebuildDailyMetrics, type RebuildFlowRun } from "@/modules/kanban/domain/daily-rebuild";

const REBUILD_WINDOW_DAYS = 365;

export async function rebuildKanbanMetrics(workspaceId: string, now = new Date()) {
  if (process.env.KANBAN_PERSISTENCE_MODE !== "postgres") return { rows: 0, runs: 0 };
  const prisma = getPrisma();
  const from = new Date(now.getTime() - REBUILD_WINDOW_DAYS * 86_400_000);
  const runs = await prisma.issueFlowRun.findMany({
    where: { workspaceId, committedAt: { gte: from } },
    include: {
      issue: { select: { blockedFromStateId: true } },
      team: { select: { id: true, workspace: { select: { timezone: true } } } },
      transitions: { select: { toStateId: true, occurredAt: true }, orderBy: { occurredAt: "asc" } },
    },
  });
  const grouped = new Map<string, { timezone: string; runs: RebuildFlowRun[] }>();
  for (const run of runs) {
    const timezone = run.team.workspace.timezone || "UTC";
    const group = grouped.get(run.teamId) ?? { timezone, runs: [] };
    group.runs.push({
      workspaceId: run.workspaceId, teamId: run.teamId, workflowId: run.workflowId, classOfService: run.classOfService,
      committedAt: run.committedAt, deliveredAt: run.deliveredAt, cancelledAt: run.cancelledAt,
      blockedTimeSeconds: run.blockedTimeSeconds, blocked: Boolean(run.issue.blockedFromStateId), dataQuality: run.dataQuality,
      transitions: run.transitions,
    });
    grouped.set(run.teamId, group);
  }
  let rowCount = 0;
  await prisma.$transaction(async (tx) => {
    await tx.kanbanMetricDaily.deleteMany({ where: { workspaceId, reportingDate: { gte: new Date(`${from.toISOString().slice(0, 10)}T00:00:00.000Z`) } } });
    for (const { timezone, runs: teamRuns } of grouped.values()) {
      const rows = rebuildDailyMetrics({ runs: teamRuns, timezone, from, to: now });
      for (const row of rows) {
        const reportingDate = new Date(`${row.reportingDate}T00:00:00.000Z`);
        await tx.kanbanMetricDaily.create({ data: { workspaceId: row.workspaceId, teamId: row.teamId, workflowId: row.workflowId, reportingDate, stateId: row.stateId, classOfService: row.classOfService, endOfDayWip: row.endOfDayWip, arrivals: row.arrivals, commitments: row.commitments, deliveries: row.deliveries, cancellations: row.cancellations, blockedItems: row.blockedItems, accumulatedBlockedSeconds: row.accumulatedBlockedSeconds, dataQuality: row.dataQuality, lastObservedAt: now } });
        rowCount += 1;
      }
    }
    await tx.workerCheckpoint.upsert({ where: { workspaceId_key: { workspaceId, key: "kanban:metric-rebuild" } }, update: { cursor: { rebuiltAt: now.toISOString(), rows: rowCount } as Prisma.InputJsonValue }, create: { workspaceId, key: "kanban:metric-rebuild", cursor: { rebuiltAt: now.toISOString(), rows: rowCount } as Prisma.InputJsonValue } });
  });
  return { rows: rowCount, runs: runs.length };
}
