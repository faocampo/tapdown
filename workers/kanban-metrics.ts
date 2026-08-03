import { Prisma } from "@/generated/prisma/client";
import { getPrisma } from "@/lib/db";
import {
  rebuildDailyMetrics,
  type RebuildArrival,
  type RebuildFlowRun,
} from "@/modules/kanban/domain/daily-rebuild";
import { bucketDate } from "@/modules/kanban/domain/metrics";

const REBUILD_WINDOW_DAYS = 365;

export interface MetricRebuildScope {
  teamId?: string;
  issueId?: string;
  from?: Date;
  observedAt?: Date;
}

function metricKey(input: { reportingDate: Date | string; stateId: string | null; classOfService: string | null }) {
  const date = input.reportingDate instanceof Date ? input.reportingDate.toISOString().slice(0, 10) : input.reportingDate;
  return `${date}:${input.stateId ?? "__none__"}:${input.classOfService ?? "__none__"}`;
}

export async function rebuildKanbanMetrics(workspaceId: string, scope: MetricRebuildScope = {}) {
  if (process.env.KANBAN_PERSISTENCE_MODE !== "postgres") return { rows: 0, runs: 0, arrivals: 0, deleted: 0 };
  const prisma = getPrisma();
  let observedAt = scope.observedAt ?? new Date();
  let teamId = scope.teamId;
  const defaultFrom = new Date(observedAt.getTime() - REBUILD_WINDOW_DAYS * 86_400_000);
  let from = scope.from ? new Date(Math.min(defaultFrom.getTime(), scope.from.getTime())) : defaultFrom;

  if (scope.issueId) {
    const issue = await prisma.issue.findFirst({
      where: { id: scope.issueId, workspaceId },
      select: {
        teamId: true,
        createdAt: true,
        updatedAt: true,
        stateTransitions: { select: { occurredAt: true }, orderBy: { occurredAt: "desc" }, take: 1 },
        blocks: { select: { startedAt: true, resolvedAt: true }, orderBy: { startedAt: "desc" } },
      },
    });
    if (issue) {
      teamId = issue.teamId;
      from = new Date(Math.min(from.getTime(), issue.createdAt.getTime()));
      const watermark = Math.max(
        issue.createdAt.getTime(),
        issue.updatedAt.getTime(),
        issue.stateTransitions[0]?.occurredAt.getTime() ?? 0,
        ...issue.blocks.flatMap((block) => [block.startedAt.getTime(), block.resolvedAt?.getTime() ?? 0]),
      );
      if (!scope.observedAt && watermark > 0) observedAt = new Date(watermark);
    }
  }

  const teams = await prisma.team.findMany({
    where: { workspaceId, id: teamId, workflowId: { not: null }, isArchived: false },
    select: { id: true, workflowId: true, workspace: { select: { timezone: true } } },
  });
  if (!teams.length) return { rows: 0, runs: 0, arrivals: 0, deleted: 0 };
  const teamIds = teams.map((team) => team.id);

  const [runs, arrivalRows] = await Promise.all([
    prisma.issueFlowRun.findMany({
      where: {
        workspaceId,
        teamId: { in: teamIds },
        committedAt: { lte: observedAt },
        OR: [
          { deliveredAt: null, cancelledAt: null },
          { deliveredAt: { gte: from } },
          { cancelledAt: { gte: from } },
        ],
      },
      include: {
        issue: {
          select: {
            blocks: {
              where: { startedAt: { lte: observedAt }, OR: [{ resolvedAt: null }, { resolvedAt: { gte: from } }] },
              select: { startedAt: true, resolvedAt: true },
              orderBy: { startedAt: "asc" },
            },
          },
        },
        policy: { select: { statePolicies: { select: { stateId: true, flowKind: true } } } },
        transitions: {
          select: { fromStateId: true, toStateId: true, occurredAt: true },
          orderBy: { occurredAt: "asc" },
        },
      },
      orderBy: [{ teamId: "asc" }, { committedAt: "asc" }, { id: "asc" }],
    }),
    prisma.issue.findMany({
      where: { workspaceId, teamId: { in: teamIds }, createdAt: { gte: from, lte: observedAt } },
      select: {
        workspaceId: true,
        teamId: true,
        stateId: true,
        classOfService: true,
        createdAt: true,
        team: { select: { workflowId: true } },
        stateTransitions: { select: { fromStateId: true }, orderBy: { occurredAt: "asc" }, take: 1 },
      },
      orderBy: [{ teamId: "asc" }, { createdAt: "asc" }, { id: "asc" }],
    }),
  ]);

  const grouped = new Map<string, { timezone: string; runs: RebuildFlowRun[]; arrivals: RebuildArrival[] }>();
  for (const team of teams) {
    grouped.set(team.id, { timezone: team.workspace.timezone || "UTC", runs: [], arrivals: [] });
  }
  for (const run of runs) {
    const group = grouped.get(run.teamId);
    if (!group) continue;
    const stateKinds = Object.fromEntries(run.policy.statePolicies.map((state) => [state.stateId, state.flowKind]));
    group.runs.push({
      workspaceId: run.workspaceId,
      teamId: run.teamId,
      workflowId: run.workflowId,
      classOfService: run.classOfService,
      committedAt: run.committedAt,
      deliveredAt: run.deliveredAt,
      cancelledAt: run.cancelledAt,
      dataQuality: run.dataQuality,
      initialStateId: run.transitions[0]?.fromStateId ?? run.transitions[0]?.toStateId,
      stateKinds,
      transitions: run.transitions,
      blocks: run.issue.blocks.filter((block) => {
        const end = run.deliveredAt ?? run.cancelledAt ?? observedAt;
        return block.startedAt <= end && (!block.resolvedAt || block.resolvedAt >= run.committedAt);
      }),
    });
  }
  for (const issue of arrivalRows) {
    const group = grouped.get(issue.teamId);
    if (!group || !issue.team.workflowId) continue;
    group.arrivals.push({
      workspaceId: issue.workspaceId,
      teamId: issue.teamId,
      workflowId: issue.team.workflowId,
      stateId: issue.stateTransitions[0]?.fromStateId ?? issue.stateId,
      classOfService: issue.classOfService,
      occurredAt: issue.createdAt,
      dataQuality: "exact",
    });
  }

  let rowCount = 0;
  let deleted = 0;
  await prisma.$transaction(async (tx) => {
    for (const [currentTeamId, group] of grouped) {
      const team = teams.find((candidate) => candidate.id === currentTeamId)!;
      const rows = rebuildDailyMetrics({ runs: group.runs, arrivals: group.arrivals, timezone: group.timezone, from, to: observedAt });
      const firstReportingDate = bucketDate(from, group.timezone);
      const lastReportingDate = bucketDate(observedAt, group.timezone);
      const existing = await tx.kanbanMetricDaily.findMany({
        where: {
          workspaceId,
          teamId: currentTeamId,
          workflowId: team.workflowId!,
          reportingDate: {
            gte: new Date(`${firstReportingDate}T00:00:00.000Z`),
            lte: new Date(`${lastReportingDate}T00:00:00.000Z`),
          },
        },
        select: { id: true, reportingDate: true, stateId: true, classOfService: true },
      });
      const rebuiltKeys = new Set(rows.map((row) => metricKey({ reportingDate: row.reportingDate, stateId: row.stateId, classOfService: row.classOfService })));
      const staleIds = existing.filter((row) => !rebuiltKeys.has(metricKey(row))).map((row) => row.id);
      if (staleIds.length) {
        const result = await tx.kanbanMetricDaily.deleteMany({ where: { id: { in: staleIds } } });
        deleted += result.count;
      }
      for (const row of rows) {
        const reportingDate = new Date(`${row.reportingDate}T00:00:00.000Z`);
        const key = {
          workspaceId: row.workspaceId,
          teamId: row.teamId,
          workflowId: row.workflowId,
          reportingDate,
          stateId: row.stateId,
          classOfService: row.classOfService,
        };
        const data = {
          endOfDayWip: row.endOfDayWip,
          arrivals: row.arrivals,
          commitments: row.commitments,
          deliveries: row.deliveries,
          cancellations: row.cancellations,
          blockedItems: row.blockedItems,
          accumulatedBlockedSeconds: row.accumulatedBlockedSeconds,
          dataQuality: row.dataQuality,
          lastObservedAt: observedAt,
        };
        await tx.kanbanMetricDaily.upsert({
          where: { workspaceId_teamId_workflowId_reportingDate_stateId_classOfService: key },
          update: data,
          create: { ...key, ...data },
        });
        rowCount += 1;
      }
    }
    await tx.workerCheckpoint.upsert({
      where: { workspaceId_key: { workspaceId, key: "kanban:metric-rebuild" } },
      update: { cursor: { sourceWatermark: observedAt.toISOString(), from: from.toISOString(), rows: rowCount, runs: runs.length, arrivals: arrivalRows.length } as Prisma.InputJsonValue },
      create: { workspaceId, key: "kanban:metric-rebuild", cursor: { sourceWatermark: observedAt.toISOString(), from: from.toISOString(), rows: rowCount, runs: runs.length, arrivals: arrivalRows.length } as Prisma.InputJsonValue },
    });
  });
  return { rows: rowCount, runs: runs.length, arrivals: arrivalRows.length, deleted };
}
