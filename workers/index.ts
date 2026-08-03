import { Prisma } from "@/generated/prisma/client";
import { evaluateAdditionalFlowSignals, flowSignalWindow } from "@/modules/kanban/domain/signals";
import { ingestIntegrationDemandSignal } from "@/modules/integrations/demand-ingestion";
import { associateSlackDemandThread, persistIntegrationProjection } from "@/modules/integrations/projection";
import { deliverSlackOutboxJob, DeliveryError } from "@/modules/integrations/delivery-runtime";
import { sanitizeWorkerDiagnostic } from "./diagnostics";

export interface Job<T = unknown> { id: string; type: string; attempt: number; workspaceId: string; payload: T }
export interface JobContext { log: (event: Record<string, unknown>) => void; markCompleted: (id: string) => Promise<void>; markFailed: (id: string, error: string, retryAt?: Date) => Promise<void>; enqueue?: (job: Omit<Job, "attempt">) => Promise<void>; maxAttempts?: number }

export function resolveNotificationRecipients(input: { userIds: string[]; teamId: string; preferences: Array<{ userId: string; scopeKey: string; enabled: boolean }>; defaultEnabled?: boolean }) {
  const userIds = [...new Set(input.userIds)];
  return userIds.filter((userId) => {
    const teamPreference = input.preferences.find((preference) => preference.userId === userId && preference.scopeKey === `team:${input.teamId}`);
    const userPreference = input.preferences.find((preference) => preference.userId === userId && preference.scopeKey === "user");
    return (teamPreference ?? userPreference)?.enabled ?? input.defaultEnabled ?? true;
  });
}

function objectRecord(value: unknown) {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function slackChannelFor(config: unknown, input: { teamId?: string; viewId?: string }) {
  const settings = objectRecord(config);
  const viewChannels = objectRecord(settings.viewChannelMappings);
  const teamChannels = objectRecord(settings.teamChannelMappings);
  const candidate = input.viewId && typeof viewChannels[input.viewId] === "string"
    ? viewChannels[input.viewId]
    : input.teamId && typeof teamChannels[input.teamId] === "string"
      ? teamChannels[input.teamId]
      : settings.defaultChannelId;
  return typeof candidate === "string" && /^[A-Z0-9]{2,100}$/i.test(candidate) ? candidate : undefined;
}

function optionalDate(value: unknown) {
  if (typeof value !== "string") return undefined;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? undefined : parsed;
}

async function rebuildMetricProjection(job: Job, context: JobContext) {
  if (process.env.KANBAN_PERSISTENCE_MODE !== "postgres") {
    context.log({ event: "kanban_metric_rebuild_skipped", workspace_id: job.workspaceId, job_id: job.id, persistence: "disabled" });
    return;
  }
  const payload = job.payload as { issueId?: string; teamId?: string; occurredAt?: string; scheduledAt?: string; delivered?: boolean; workflowId?: string };
  const { rebuildKanbanMetrics } = await import("./kanban-metrics");
  const result = await rebuildKanbanMetrics(job.workspaceId, {
    issueId: payload.issueId,
    teamId: payload.teamId,
    from: optionalDate(payload.occurredAt),
    observedAt: job.type === "kanban.metric.rebuild" ? optionalDate(payload.scheduledAt) : undefined,
  });
  context.log({
    event: "kanban_metric_rebuild",
    workspace_id: job.workspaceId,
    job_id: job.id,
    source_event: job.type,
    issue_id: payload.issueId,
    team_id: payload.teamId,
    ...result,
  });
  if (job.type === "kanban.issue.transitioned" && payload.delivered) {
    const { getPrisma } = await import("@/lib/db");
    const invalidated = await getPrisma().forecastCache.deleteMany({
      where: { workspaceId: job.workspaceId, teamId: payload.teamId, workflowId: payload.workflowId },
    });
    context.log({
      event: "kanban_forecast_cache_invalidated",
      workspace_id: job.workspaceId,
      job_id: job.id,
      team_id: payload.teamId,
      workflow_id: payload.workflowId,
      deleted: invalidated.count,
      reason: "delivery",
    });
  }
}

async function evaluateKanbanAlerts(workspaceId: string, now = new Date()) {
  if (process.env.KANBAN_PERSISTENCE_MODE !== "postgres") return 0;
  const { getPrisma } = await import("@/lib/db");
  const prisma = getPrisma();
  const windowKey = flowSignalWindow(now);
  const recipientCache = new Map<string, string[]>();
  const recipientsFor = async (teamId: string, outcome: string, channel: "in_app" | "slack") => {
    const cacheKey = `${teamId}:${outcome}:${channel}`;
    const cached = recipientCache.get(cacheKey);
    if (cached) return cached;
    const [teamMembers, admins] = await Promise.all([
      prisma.teamMembership.findMany({ where: { teamId }, select: { userId: true } }),
      prisma.membership.findMany({ where: { workspaceId, status: "active", role: "admin" }, select: { userId: true } }),
    ]);
    const userIds = [...new Set([...teamMembers.map((member) => member.userId), ...admins.map((member) => member.userId)])];
    if (!userIds.length) { recipientCache.set(cacheKey, []); return []; }
    const preferences = await prisma.notificationPreference.findMany({ where: { workspaceId, userId: { in: userIds }, outcome, channel, scopeKey: { in: ["user", `team:${teamId}`] } }, select: { userId: true, scopeKey: true, enabled: true } });
    const eligible = resolveNotificationRecipients({ userIds, teamId, preferences, defaultEnabled: channel === "in_app" });
    recipientCache.set(cacheKey, eligible);
    return eligible;
  };
  const [issues, overdueOverrides, slackIntegration] = await Promise.all([
    prisma.issue.findMany({ where: { workspaceId, archivedAt: null, deliveredAt: null }, include: { team: { select: { id: true, workflowId: true } }, blocks: { where: { resolvedAt: null }, select: { id: true, escalationAt: true } } }, take: 5_000 }),
    prisma.wipLimitOverride.findMany({
      where: { workspaceId, resolvedAt: null, expiresAt: { lte: now }, issue: { archivedAt: null } },
      select: { id: true, expiresAt: true, issue: { select: { id: true, teamId: true, identifier: true } }, limit: { select: { name: true } } },
      take: 5_000,
      orderBy: [{ expiresAt: "asc" }, { id: "asc" }],
    }),
    prisma.integration.findFirst({ where: { workspaceId, provider: "slack", status: "active" }, select: { id: true, config: true } }),
  ]);
  const issuesByTeam = new Map<string, typeof issues>();
  for (const issue of issues) issuesByTeam.set(issue.teamId, [...(issuesByTeam.get(issue.teamId) ?? []), issue]);
  const workflowIds = [...new Set(issues.map((issue) => issue.team.workflowId).filter((id): id is string => Boolean(id)))];
  const policies = workflowIds.length ? await prisma.kanbanPolicy.findMany({ where: { workspaceId, workflowId: { in: workflowIds }, status: { in: ["observing", "enforced"] } }, include: { sles: true, classPolicies: true, limits: { include: { states: { select: { stateId: true } } } }, workflow: { select: { states: { select: { id: true, position: true } } } } }, orderBy: { version: "desc" } }) : [];
  const policiesByWorkflow = new Map<string, (typeof policies)[number]>();
  for (const policy of policies) if (!policiesByWorkflow.has(policy.workflowId)) policiesByWorkflow.set(policy.workflowId, policy);
  const additionalSignalsEmitted = new Set<string>();
  let created = 0;
  const emit = async (input: { teamId: string; issueId?: string; outcome: string; type: string; title: string; body: string; actionUrl: string; deduplicationKey: string }) => {
    const recipients = await recipientsFor(input.teamId, input.outcome, "in_app");
    const result = await prisma.kanbanNotification.createMany({
      data: recipients.map((recipientId) => ({
        workspaceId,
        teamId: input.teamId,
        issueId: input.issueId,
        recipientId,
        type: input.type,
        title: input.title,
        body: input.body,
        actionUrl: input.actionUrl,
        deduplicationKey: `${input.deduplicationKey}:${recipientId}`,
      })),
      skipDuplicates: true,
    });
    created += result.count;
    if (slackIntegration) {
      const channelId = slackChannelFor(slackIntegration.config, { teamId: input.teamId });
      const slackRecipients = channelId ? await recipientsFor(input.teamId, input.outcome, "slack") : [];
      for (const recipientId of slackRecipients) {
        const deduplicationKey = `slack:${input.deduplicationKey}:${recipientId}`;
        await prisma.outboxEvent.upsert({
          where: { deduplicationKey },
          update: {},
          create: {
            workspaceId,
            eventType: "slack.delivery",
            aggregateType: "kanban_notification",
            aggregateId: input.issueId ?? input.teamId,
            payload: {
              channelId,
              text: `${input.title}\n${input.body}`,
              outcome: input.outcome,
              teamId: input.teamId,
              recipientId,
              scopeType: "team",
              scopeId: input.teamId,
              actionUrl: input.actionUrl,
            } as Prisma.InputJsonValue,
            deduplicationKey,
          },
        });
      }
    }
  };
  for (const override of overdueOverrides) {
    await emit({
      teamId: override.issue.teamId,
      issueId: override.issue.id,
      outcome: "wip_override_overdue",
      type: "wip_override_overdue",
      title: `${override.issue.identifier} WIP override is overdue`,
      body: `${override.limit.name} remained overridden after ${override.expiresAt?.toISOString() ?? "its expiry"}.`,
      actionUrl: `/w/curve/issues?selected=${override.issue.id}`,
      deduplicationKey: `hourly:override:${override.id}:${windowKey}`,
    });
  }
  for (const issue of issues) {
    const policy = issue.team.workflowId ? policiesByWorkflow.get(issue.team.workflowId) ?? null : null;
    if (!policy) continue;
    const sle = policy.sles.find((candidate) => candidate.classOfService === issue.classOfService) ?? policy.sles.find((candidate) => candidate.classOfService === null);
    if (issue.committedAt && sle) {
      const progress = (now.getTime() - issue.committedAt.getTime()) / 1000 / sle.targetSeconds;
      const status = progress >= 1 ? "breached" : progress >= .7 ? "warning" : null;
      if (status) await emit({ teamId: issue.teamId, issueId: issue.id, outcome: status === "breached" ? "sle_breach" : "sle_warning", type: `sle_${status}`, title: `${issue.identifier} SLE ${status}`, body: `Work-item age is ${Math.round(progress * 100)}% of the ${sle.targetProbability}% target.`, actionUrl: `/w/curve/issues?selected=${issue.id}`, deduplicationKey: `hourly:sle:${issue.id}:${policy.version}:${status}:${windowKey}` });
    }
    if (issue.committedAt) for (const block of issue.blocks) if (block.escalationAt && block.escalationAt <= now) await emit({ teamId: issue.teamId, issueId: issue.id, outcome: "blocker_escalation", type: "blocker_escalation", title: `${issue.identifier} blocker requires escalation`, body: "A blocker passed its configured escalation time.", actionUrl: `/w/curve/issues?selected=${issue.id}`, deduplicationKey: `hourly:block:${block.id}:${windowKey}` });
    const classPolicy = policy.classPolicies.find((candidate) => candidate.key === issue.classOfService);
    const threshold = classPolicy?.inactivityThresholdSeconds;
    if (issue.committedAt && threshold && issue.currentStateEnteredAt && now.getTime() - issue.currentStateEnteredAt.getTime() >= threshold * 1000) await emit({ teamId: issue.teamId, issueId: issue.id, outcome: "stale_work", type: "stale_work", title: `${issue.identifier} may be stale`, body: `No state change for ${Math.round((now.getTime() - issue.currentStateEnteredAt.getTime()) / 86_400_000)} days.`, actionUrl: `/w/curve/issues?selected=${issue.id}`, deduplicationKey: `hourly:stale:${issue.id}:${policy.version}:${windowKey}` });
    const signalCacheKey = `${issue.teamId}:${policy.id}`;
    if (!additionalSignalsEmitted.has(signalCacheKey)) {
      const signals = evaluateAdditionalFlowSignals({
        policy: {
          id: policy.id,
          version: policy.version,
          commitmentStateId: policy.commitmentStateId ?? "",
          deliveryStateId: policy.deliveryStateId ?? "",
          states: policy.workflow.states,
          limits: policy.limits.map((limit) => ({ id: limit.id, name: limit.name, scope: limit.scope, maxItems: limit.maxItems, classOfService: limit.classOfService, stateIds: limit.states.map((state) => state.stateId) })),
          serviceLevels: policy.sles.map((sle) => ({ targetSeconds: sle.targetSeconds, classOfService: sle.classOfService })),
        },
        issues: issuesByTeam.get(issue.teamId) ?? [],
        now,
        windowKey,
      });
      for (const signal of signals) await emit(signal);
      additionalSignalsEmitted.add(signalCacheKey);
    }
  }
  return created;
}

async function linkNormalizedIntegrationEvent(job: Job, context: JobContext) {
  if (process.env.KANBAN_PERSISTENCE_MODE !== "postgres") { context.log({ event: "integration_issue_linking_skipped", workspace_id: job.workspaceId, job_id: job.id, persistence: "disabled" }); return; }
  const payload = job.payload as { webhookEventId?: string; provider?: string; normalized?: Record<string, unknown>; requestId?: string };
  const webhookEventId = payload.webhookEventId;
  const normalized = payload.normalized ?? {};
  if (!webhookEventId || (payload.provider !== "gitlab" && payload.provider !== "slack")) throw new Error("A provider and webhook event are required for integration processing.");
  const { getPrisma } = await import("@/lib/db");
  const prisma = getPrisma();
  const identifiers = Array.from(new Set((Array.isArray(normalized.issueIdentifiers) ? normalized.issueIdentifiers : Array.isArray(normalized.identifiers) ? normalized.identifiers : []).map(String))).slice(0, 100);
  const projectUrl = typeof normalized.projectUrl === "string" ? normalized.projectUrl : undefined;
  const mergeRequestId = typeof normalized.mergeRequestId === "string" ? normalized.mergeRequestId : undefined;
  const mergeRequestUrl = typeof normalized.mergeRequestUrl === "string" ? normalized.mergeRequestUrl : projectUrl;
  const commitIds = Array.isArray(normalized.commitIds) ? normalized.commitIds.map(String).filter(Boolean).slice(0, 100) : [];
  const channelId = typeof normalized.channelId === "string" ? normalized.channelId : undefined;
  const threadId = typeof normalized.threadId === "string" ? normalized.threadId : undefined;
  let linkedCount = 0;
  let artifactCount = 0;
  let artifactLinkCount = 0;
  let threadAssociationCount = 0;
  let demandCount = 0;
  let demandStatus = "no_signal";
  await prisma.$transaction(async (tx) => {
    const event = await tx.webhookEvent.findFirst({
      where: { id: webhookEventId, workspaceId: job.workspaceId, integration: { workspaceId: job.workspaceId } },
      select: {
        id: true,
        providerEventId: true,
        payloadHash: true,
        integration: { select: { id: true, provider: true, config: true, ownerId: true } },
      },
    });
    if (!event) throw new Error("Webhook event was not found for processing.");
    const provider = event.integration.provider;
    if (provider !== "gitlab" && provider !== "slack") throw new Error("The configured integration provider is not supported for demand ingestion.");
    if (provider !== payload.provider) throw new Error("Webhook provider does not match the configured integration.");
    const linked: string[] = [];
    const auditActor = await tx.membership.findFirst({
      where: { workspaceId: job.workspaceId, status: "active", role: { in: ["admin", "manager"] } },
      select: { userId: true },
    });
    const issues = identifiers.length
      ? await tx.issue.findMany({ where: { workspaceId: job.workspaceId, identifier: { in: identifiers }, archivedAt: null }, select: { id: true, identifier: true, teamId: true } })
      : [];
    const issueByIdentifier = new Map(issues.map((issue) => [issue.identifier, issue]));
    for (const identifier of identifiers) {
      const issue = issueByIdentifier.get(identifier);
      if (!issue) continue;
      const baseExternalId = provider === "gitlab" && mergeRequestId ? `merge-request:${mergeRequestId}` : provider === "slack" && channelId && threadId ? `thread:${channelId}:${threadId}` : null;
      if (baseExternalId) {
        await tx.externalLink.upsert({ where: { workspaceId_provider_externalId: { workspaceId: job.workspaceId, provider, externalId: `${baseExternalId}:${identifier}` } }, update: {}, create: { workspaceId: job.workspaceId, issueId: issue.id, type: provider === "gitlab" ? "merge_request" : "slack_thread", title: provider === "gitlab" ? `GitLab merge request !${mergeRequestId}` : "Slack discussion", url: provider === "gitlab" ? (mergeRequestUrl ?? projectUrl ?? `gitlab://${mergeRequestId}`) : `slack://${channelId}/${threadId}`, provider, externalId: `${baseExternalId}:${identifier}`, metadata: { provider, baseExternalId, identifier, webhookEventId } as Prisma.InputJsonValue } });
        linked.push(`${identifier}:${baseExternalId}`);
      }
      if (provider === "gitlab") for (const commitId of commitIds) {
        const externalId = `commit:${commitId}:${identifier}`;
        await tx.externalLink.upsert({ where: { workspaceId_provider_externalId: { workspaceId: job.workspaceId, provider, externalId } }, update: {}, create: { workspaceId: job.workspaceId, issueId: issue.id, type: "commit", title: `GitLab commit ${commitId.slice(0, 10)}`, url: projectUrl ? `${projectUrl}/-/commit/${commitId}` : `gitlab://commit/${commitId}`, provider, externalId, metadata: { provider, identifier, webhookEventId } as Prisma.InputJsonValue } });
        linked.push(`${identifier}:${commitId}`);
      }
    }
    const demand = await ingestIntegrationDemandSignal(tx, {
      workspaceId: job.workspaceId,
      provider,
      providerEventId: event.providerEventId,
      webhookEventId: event.id,
      eventPayloadHash: event.payloadHash,
      normalized,
      integration: {
        config: event.integration.config,
        ownerId: event.integration.ownerId,
      },
      fallbackActorId: auditActor?.userId,
      requestId: job.id,
    });
    const projection = await persistIntegrationProjection(tx, {
      workspaceId: job.workspaceId,
      provider,
      integrationId: event.integration.id,
      webhookEventId: event.id,
      providerEventId: event.providerEventId,
      normalized,
      config: event.integration.config,
      issues,
    });
    artifactCount = projection.artifactCount;
    artifactLinkCount = projection.artifactLinkCount;
    threadAssociationCount = projection.threadAssociationCount;
    if (provider === "slack" && await associateSlackDemandThread(tx, {
      workspaceId: job.workspaceId,
      integrationId: event.integration.id,
      webhookEventId: event.id,
      providerEventId: event.providerEventId,
      normalized,
      demandItemId: "demandItemId" in demand ? demand.demandItemId : undefined,
      teamId: "teamId" in demand ? demand.teamId : undefined,
    })) threadAssociationCount += 1;
    demandCount = demand.created ? 1 : 0;
    demandStatus = demand.status;
    linkedCount = linked.length;
    if (linked.length && auditActor) await tx.activity.create({ data: { workspaceId: job.workspaceId, actorId: auditActor.userId, eventType: "integration.issue_links.created", newValue: { webhookEventId, provider, links: linked } as Prisma.InputJsonValue, requestId: job.id } });
    await tx.webhookEvent.update({ where: { id: event.id }, data: { status: "completed", processedAt: new Date(), failureClass: null, errorMessage: null } });
  });
  context.log({ event: "integration_webhook_processing_completed", workspace_id: job.workspaceId, job_id: job.id, request_id: payload.requestId, provider: payload.provider, linked_count: linkedCount, artifact_count: artifactCount, artifact_link_count: artifactLinkCount, thread_association_count: threadAssociationCount, demand_count: demandCount, demand_status: demandStatus });
}

function webhookFailure(error: unknown) {
  const raw = error instanceof Error ? error.message : "Unknown webhook processing error";
  const code = error && typeof error === "object" && "code" in error && typeof error.code === "string" ? error.code : "processing_error";
  return { failureClass: code, errorMessage: raw.replace(/postgres(?:ql)?:\/\/[^\s]+/gi, "postgres://[redacted]").replace(/(password|token|secret)=([^&\s]+)/gi, "$1=[redacted]").slice(0, 1_000) };
}

const handlers: Record<string, (job: Job, context: JobContext) => Promise<void>> = {
  "progress.recalculate": async (job, context) => context.log({ event: "progress_recalculation_requested", workspace_id: job.workspaceId, job_id: job.id }),
  "search.index": async (job, context) => context.log({ event: "search_index_requested", workspace_id: job.workspaceId, job_id: job.id }),
  "saved_view.created": async (job, context) => context.log({ event: "saved_view_created", workspace_id: job.workspaceId, job_id: job.id }),
  "saved_view.updated": async (job, context) => {
    context.log({ event: "saved_view_updated", workspace_id: job.workspaceId, job_id: job.id });
    if (process.env.KANBAN_PERSISTENCE_MODE !== "postgres") return;
    const viewId = (job.payload as { viewId?: string }).viewId;
    if (!viewId) throw new Error("A saved view id is required for subscription delivery.");
    const { getPrisma } = await import("@/lib/db");
    const prisma = getPrisma();
    const [view, subscriptions] = await Promise.all([
      prisma.savedView.findFirst({ where: { id: viewId, workspaceId: job.workspaceId }, select: { id: true, name: true, teamId: true } }),
      prisma.notificationPreference.findMany({ where: { workspaceId: job.workspaceId, scopeType: "view", scopeId: viewId, outcome: "view_updates", enabled: true }, select: { userId: true, channel: true } }),
    ]);
    if (!view) return;
    await prisma.kanbanNotification.createMany({
      data: subscriptions.filter((subscription) => subscription.channel === "in_app").map((subscription) => ({ workspaceId: job.workspaceId, teamId: view.teamId, recipientId: subscription.userId, type: "saved_view_updated", title: `${view.name} was updated`, body: "A saved view you follow has new definition or visibility changes.", actionUrl: `/w/curve/issues?view=${view.id}`, deduplicationKey: `saved-view-updated:${job.id}:${subscription.userId}` })),
      skipDuplicates: true,
    });
    const slackSubscriptions = subscriptions.filter((subscription) => subscription.channel === "slack");
    if (slackSubscriptions.length) {
      const integration = await prisma.integration.findFirst({ where: { workspaceId: job.workspaceId, provider: "slack", status: "active" }, select: { config: true } });
      const channelId = integration ? slackChannelFor(integration.config, { teamId: view.teamId ?? undefined, viewId: view.id }) : undefined;
      if (channelId) for (const subscription of slackSubscriptions) {
        const deduplicationKey = `slack-view-updated:${job.id}:${subscription.userId}`;
        await prisma.outboxEvent.upsert({
          where: { deduplicationKey },
          update: {},
          create: {
            workspaceId: job.workspaceId,
            eventType: "slack.delivery",
            aggregateType: "saved_view",
            aggregateId: view.id,
            payload: {
              channelId,
              text: `${view.name} was updated in Curve.`,
              outcome: "view_updates",
              teamId: view.teamId ?? undefined,
              recipientId: subscription.userId,
              scopeType: "view",
              scopeId: view.id,
              actionUrl: `/w/curve/issues?view=${view.id}`,
            } as Prisma.InputJsonValue,
            deduplicationKey,
          },
        });
      }
    }
  },
  "issue.created": rebuildMetricProjection,
  "gitlab.event": async (job, context) => context.log({ event: "gitlab_event_processing", workspace_id: job.workspaceId, job_id: job.id }),
  "slack.delivery": async (job, context) => {
    const result = await deliverSlackOutboxJob(job, context.maxAttempts ?? 8);
    context.log({ event: "slack_delivery_completed", workspace_id: job.workspaceId, job_id: job.id, outcome: result.outcome, response_class: result.responseClass, provider_message_id: result.providerMessageId });
  },
  "integration.webhook.received": async (job, context) => {
    const payload = job.payload as { webhookEventId?: string; provider?: string; normalized?: unknown; requestId?: string };
    if (process.env.KANBAN_PERSISTENCE_MODE !== "postgres" || !payload.webhookEventId) { context.log({ event: "integration_webhook_normalized", workspace_id: job.workspaceId, job_id: job.id, provider: payload.provider, request_id: payload.requestId }); return; }
    const { getPrisma } = await import("@/lib/db");
    const prisma = getPrisma();
    const event = await prisma.webhookEvent.findFirst({ where: { id: payload.webhookEventId, workspaceId: job.workspaceId, integration: { workspaceId: job.workspaceId } }, select: { id: true, integrationId: true, providerEventId: true } });
    if (!event) throw new Error("Webhook event was not found for processing.");
    await prisma.webhookEvent.update({ where: { id: event.id }, data: { status: "processing", processedAt: null, failureClass: null, errorMessage: null, attempts: { increment: 1 } } });
    try {
      await linkNormalizedIntegrationEvent(job, context);
      await prisma.integration.update({ where: { id: event.integrationId }, data: { lastSuccessAt: new Date(), lastFailureAt: null, lastErrorClass: null, cursor: event.providerEventId } });
    } catch (error) {
      const failure = webhookFailure(error);
      const terminal = job.attempt >= (context.maxAttempts ?? 8);
      await prisma.$transaction([
        prisma.webhookEvent.update({ where: { id: event.id }, data: { status: terminal ? "dead_letter" : "failed", processedAt: terminal ? new Date() : null, failureClass: failure.failureClass, errorMessage: failure.errorMessage } }),
        prisma.integration.update({ where: { id: event.integrationId }, data: { lastFailureAt: new Date(), lastErrorClass: failure.failureClass } }),
      ]);
      throw error;
    }
  },
  "ai.proposal": async (job, context) => context.log({ event: "ai_proposal_processing", workspace_id: job.workspaceId, job_id: job.id }),
  "command.audit.recorded": async (job, context) => {
    const payload = job.payload as { resourceId?: string; action?: string };
    context.log({ event: "command_audit_projected", workspace_id: job.workspaceId, job_id: job.id, aggregate_id: payload.resourceId, action: payload.action });
  },
  "kanban.issue.transitioned": rebuildMetricProjection,
  "kanban.block.created": rebuildMetricProjection,
  "kanban.block.resolved": rebuildMetricProjection,
  "kanban.metric.rebuild": rebuildMetricProjection,
  "kanban.alert.evaluate": async (job, context) => {
    const scheduledAt = optionalDate((job.payload as { scheduledAt?: string }).scheduledAt) ?? new Date();
    const created = await evaluateKanbanAlerts(job.workspaceId, scheduledAt);
    context.log({ event: "kanban_alert_evaluation", workspace_id: job.workspaceId, job_id: job.id, evaluation_window: scheduledAt.toISOString(), notifications_created: created });
  },
  "agent.run.queued": async (job, context) => { const { dispatchAgentRun } = await import("@/modules/agent/application/dispatcher"); const result = await dispatchAgentRun((job.payload as { runId?: string }).runId ?? job.id); context.log({ event: "agent_execution_dispatch", workspace_id: job.workspaceId, job_id: job.id, result }); },
  "report.delivery.queued": async (job, context) => {
    const { markReportDeliveryNeedsProvider } = await import("@/modules/reports/application/runtime");
    const deliveryId = (job.payload as { deliveryId?: string }).deliveryId;
    const result = deliveryId ? await markReportDeliveryNeedsProvider(job.workspaceId, deliveryId) : { status: "invalid_payload" };
    context.log({ event: "report_delivery_provider_gate", workspace_id: job.workspaceId, job_id: job.id, delivery_id: deliveryId, result });
  },
  "kanban.review.reminder": async (job, context) => {
    context.log({ event: "kanban_review_reminder", workspace_id: job.workspaceId, job_id: job.id });
    const payload = job.payload as { cadenceId?: string; slackChannelId?: string; scheduledAt?: string; cadenceName?: string; actionUrl?: string };
    if (context.enqueue && payload.cadenceId && payload.slackChannelId) await context.enqueue({
      id: `${job.id}:slack`,
      type: "slack.delivery",
      workspaceId: job.workspaceId,
      payload: {
        channelId: payload.slackChannelId,
        text: `${payload.cadenceName ?? "Kanban review"} starts at ${payload.scheduledAt ?? "the scheduled time"}.`,
        outcome: "review_reminder",
        scopeType: "cadence",
        scopeId: payload.cadenceId,
        actionUrl: payload.actionUrl,
      },
    });
  },
  "kanban.forecast.run": async (job, context) => {
    if (process.env.KANBAN_PERSISTENCE_MODE !== "postgres") { context.log({ event: "kanban_forecast_skipped", workspace_id: job.workspaceId, job_id: job.id, persistence: "disabled" }); return; }
    const forecastJobId = (job.payload as { forecastJobId?: string }).forecastJobId;
    if (!forecastJobId) throw new Error("A forecast job id is required.");
    const { PostgresKanbanRepository } = await import("@/modules/kanban/infrastructure/postgres-repository");
    const result = await new PostgresKanbanRepository().runForecastJob(forecastJobId, job.workspaceId);
    context.log({ event: "kanban_forecast_completed", workspace_id: job.workspaceId, job_id: job.id, forecast_job_id: forecastJobId, status: result.status, error_code: "errorCode" in result ? result.errorCode : undefined });
    if (result.status === "failed" || result.status === "dead_letter") throw new Error(`Forecast job ${result.status}: ${"errorCode" in result ? result.errorCode : "INTERNAL_ERROR"}`);
  },
  "import.clickup.dry-run": async (job, context) => {
    if (process.env.KANBAN_PERSISTENCE_MODE !== "postgres") {
      context.log({ event: "clickup_import_skipped", workspace_id: job.workspaceId, job_id: job.id, persistence: "disabled" });
      return;
    }
    const importJobId = (job.payload as { importJobId?: string }).importJobId;
    if (!importJobId) throw new Error("An import job id is required.");
    const { runClickUpDryRunJob } = await import("@/modules/imports/application/clickup");
    const result = await runClickUpDryRunJob(importJobId, job.workspaceId);
    context.log({ event: "clickup_import_completed", workspace_id: job.workspaceId, job_id: job.id, import_job_id: importJobId, status: result.status, error_code: "errorCode" in result ? result.errorCode : undefined });
    if (result.status === "failed" || result.status === "dead_letter") throw new Error(`ClickUp import ${result.status}: ${"errorCode" in result ? result.errorCode : "INTERNAL_ERROR"}`);
  },
  "kanban.forecast.invalidate": async (job, context) => {
    if (process.env.KANBAN_PERSISTENCE_MODE !== "postgres") { context.log({ event: "kanban_forecast_cache_invalidation_skipped", workspace_id: job.workspaceId, job_id: job.id, persistence: "disabled" }); return; }
    const payload = job.payload as { teamId?: string; workflowId?: string };
    const { getPrisma } = await import("@/lib/db");
    const result = await getPrisma().forecastCache.deleteMany({ where: { workspaceId: job.workspaceId, teamId: payload.teamId, workflowId: payload.workflowId } });
    context.log({ event: "kanban_forecast_cache_invalidated", workspace_id: job.workspaceId, job_id: job.id, team_id: payload.teamId, workflow_id: payload.workflowId, deleted: result.count });
  },
};

export async function processJob(job: Job, context: JobContext) {
  const handler = handlers[job.type];
  if (!handler) { await context.markFailed(job.id, `Unknown job type: ${job.type}`); return; }
  try { await handler(job, context); await context.markCompleted(job.id); }
  catch (error) {
    const maximumAttempts = context.maxAttempts ?? 8;
    const retryAt = error instanceof DeliveryError
      ? error.retryable && job.attempt < maximumAttempts
        ? new Date(Date.now() + Math.max(error.retryAfterSeconds * 1_000, Math.min(300_000, 1_000 * 2 ** Math.max(0, job.attempt))))
        : undefined
      : job.attempt < maximumAttempts
        ? new Date(Date.now() + Math.min(300_000, 1_000 * 2 ** Math.max(0, job.attempt)))
        : undefined;
    await context.markFailed(job.id, sanitizeWorkerDiagnostic(error), retryAt);
  }
}

export const supportedJobTypes = Object.freeze(Object.keys(handlers));
