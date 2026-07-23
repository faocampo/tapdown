import { getPrisma } from "@/lib/db";

export async function enqueueScheduledSignals(now = new Date()) {
  if (process.env.KANBAN_PERSISTENCE_MODE !== "postgres") return 0;
  const prisma = getPrisma(); const bucket = new Date(Math.floor(now.getTime() / 3_600_000) * 3_600_000).toISOString();
  const rebuildBucket = new Date(Math.floor(now.getTime() / (6 * 3_600_000)) * (6 * 3_600_000)).toISOString();
  const workspaces = await prisma.workspace.findMany({ select: { id: true } }); let queued = 0;
  for (const workspace of workspaces) {
    const key = `kanban-alert-evaluate:${workspace.id}:${bucket}`;
    const result = await prisma.outboxEvent.upsert({ where: { deduplicationKey: key }, update: {}, create: { workspaceId: workspace.id, eventType: "kanban.alert.evaluate", aggregateType: "workspace", aggregateId: workspace.id, payload: { scheduledAt: bucket }, deduplicationKey: key } });
    if (result.createdAt.getTime() >= now.getTime() - 2_000) queued += 1;
    const rebuildKey = `kanban-metric-rebuild:${workspace.id}:${rebuildBucket}`;
    const rebuild = await prisma.outboxEvent.upsert({ where: { deduplicationKey: rebuildKey }, update: {}, create: { workspaceId: workspace.id, eventType: "kanban.metric.rebuild", aggregateType: "workspace", aggregateId: workspace.id, payload: { scheduledAt: rebuildBucket }, deduplicationKey: rebuildKey } });
    if (rebuild.createdAt.getTime() >= now.getTime() - 2_000) queued += 1;
  }
  return queued;
}

export async function enqueueReviewReminders(now = new Date()) {
  if (process.env.KANBAN_PERSISTENCE_MODE !== "postgres") return 0;
  const prisma = getPrisma();
  const candidates = await prisma.kanbanCadenceDefinition.findMany({
    where: {
      slackChannelId: { not: null },
      nextReviewAt: {
        gte: new Date(now.getTime() - 3_600_000),
        lte: new Date(now.getTime() + 30 * 86_400_000),
      },
    },
    select: {
      id: true,
      workspaceId: true,
      name: true,
      nextReviewAt: true,
      slackChannelId: true,
      reminderLeadSeconds: true,
    },
  });
  const due = candidates.filter((cadence) => cadence.nextReviewAt.getTime() - cadence.reminderLeadSeconds * 1_000 <= now.getTime());
  const workspaceIds = [...new Set(due.map((cadence) => cadence.workspaceId))];
  const workspaces = workspaceIds.length
    ? await prisma.workspace.findMany({ where: { id: { in: workspaceIds } }, select: { id: true, slug: true } })
    : [];
  const workspaceSlug = new Map(workspaces.map((workspace) => [workspace.id, workspace.slug]));
  let queued = 0;
  for (const cadence of due) {
    const key = `kanban-review-reminder:${cadence.id}:${cadence.nextReviewAt.toISOString()}`;
    await prisma.outboxEvent.upsert({
      where: { deduplicationKey: key },
      update: {},
      create: {
        workspaceId: cadence.workspaceId,
        eventType: "kanban.review.reminder",
        aggregateType: "cadence",
        aggregateId: cadence.id,
        payload: {
          cadenceId: cadence.id,
          cadenceName: cadence.name,
          slackChannelId: cadence.slackChannelId,
          scheduledAt: cadence.nextReviewAt.toISOString(),
          actionUrl: `/w/${workspaceSlug.get(cadence.workspaceId) ?? "curve"}/flow?tab=improvement`,
        },
        deduplicationKey: key,
      },
    });
    queued += 1;
  }
  return queued;
}
