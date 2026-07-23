import { Prisma } from "@/generated/prisma/client";
import { demandSignalFromNormalized, resolveDemandTeamId } from "./demand-signal";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type IntegrationDemandInput = {
  workspaceId: string;
  provider: "gitlab" | "slack";
  providerEventId: string;
  webhookEventId: string;
  eventPayloadHash: string;
  normalized: Record<string, unknown>;
  integration: {
    config: unknown;
    ownerId: string | null;
  };
  fallbackActorId?: string;
  requestId: string;
};

function objectRecord(value: unknown) {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function mappedCreatorId(config: unknown, normalized: Record<string, unknown>) {
  const externalUserId = typeof normalized.userId === "string" ? normalized.userId : undefined;
  if (!externalUserId) return undefined;
  const mapping = objectRecord(objectRecord(config).userMappings);
  const mapped = mapping[externalUserId];
  return typeof mapped === "string" && UUID.test(mapped) ? mapped : undefined;
}

async function resolveCreator(
  tx: Prisma.TransactionClient,
  input: IntegrationDemandInput,
) {
  const candidates = [...new Set([
    mappedCreatorId(input.integration.config, input.normalized),
    input.integration.ownerId ?? undefined,
  ].filter((value): value is string => Boolean(value)))];
  const activeMemberships = candidates.length
    ? await tx.membership.findMany({
      where: { workspaceId: input.workspaceId, userId: { in: candidates }, status: "active" },
      select: { userId: true },
    })
    : [];
  const activeIds = new Set(activeMemberships.map((membership) => membership.userId));
  const creatorId = candidates.find((candidate) => activeIds.has(candidate)) ?? input.fallbackActorId;
  if (!creatorId) {
    throw Object.assign(
      new Error("Integration demand ingestion requires an active mapped user, integration owner, manager, or administrator."),
      { code: "CONFIGURATION_INVALID" },
    );
  }
  return creatorId;
}

export async function ingestIntegrationDemandSignal(
  tx: Prisma.TransactionClient,
  input: IntegrationDemandInput,
) {
  const signal = demandSignalFromNormalized(input.provider, input.normalized, input.providerEventId);
  if (!signal) return { status: "no_signal" as const, created: false };

  const creatorId = await resolveCreator(tx, input);
  const configuredTeamId = resolveDemandTeamId(input.integration.config, input.provider, input.normalized);
  const team = configuredTeamId
    ? await tx.team.findFirst({
      where: { id: configuredTeamId, workspaceId: input.workspaceId, isArchived: false },
      select: { id: true },
    })
    : null;
  const teamId = team?.id ?? null;

  await tx.$queryRaw(
    Prisma.sql`select pg_advisory_xact_lock(hashtextextended(${`${input.workspaceId}:${input.provider}:${signal.externalId}`}, 0))`,
  );

  const sourceKey = {
    workspaceId: input.workspaceId,
    provider: input.provider,
    externalId: signal.externalId,
  };
  const safePayload = {
    sourceType: "integration_webhook",
    ...signal.evidence,
    title: signal.title,
    providerEventId: input.providerEventId,
    webhookEventId: input.webhookEventId,
  };
  const existingSource = await tx.demandSource.findUnique({
    where: { workspaceId_provider_externalId: sourceKey },
  });
  const source = existingSource ?? await tx.demandSource.create({
    data: {
      ...sourceKey,
      sourceUrl: signal.sourceUrl,
      payload: safePayload as Prisma.InputJsonValue,
      payloadHash: input.eventPayloadHash,
      createdBy: creatorId,
    },
  });
  const existingItem = await tx.demandItem.findUnique({ where: { sourceId: source.id } });
  if (existingItem) {
    return {
      status: "existing" as const,
      created: false,
      demandItemId: existingItem.id,
      sourceId: source.id,
      teamId: existingItem.teamId,
    };
  }

  const item = await tx.demandItem.create({
    data: {
      workspaceId: input.workspaceId,
      teamId,
      sourceId: source.id,
      title: signal.title,
      description: signal.description,
      metadata: {
        source: "integration_webhook",
        provider: input.provider,
        providerEventId: input.providerEventId,
        webhookEventId: input.webhookEventId,
        routing: {
          scope: teamId ? "team" : "workspace",
          configuredTeamId: configuredTeamId ?? null,
        },
      } as Prisma.InputJsonValue,
      createdBy: creatorId,
    },
  });
  const evidence = {
    demandId: item.id,
    sourceId: source.id,
    provider: input.provider,
    providerEventId: input.providerEventId,
    webhookEventId: input.webhookEventId,
    teamId,
  };
  await tx.activity.create({
    data: {
      workspaceId: input.workspaceId,
      actorId: creatorId,
      eventType: "demand.created_from_integration",
      newValue: evidence as Prisma.InputJsonValue,
      requestId: input.requestId,
    },
  });
  await tx.outboxEvent.create({
    data: {
      workspaceId: input.workspaceId,
      eventType: "demand.created",
      aggregateType: "demand_item",
      aggregateId: item.id,
      payload: evidence as Prisma.InputJsonValue,
      deduplicationKey: `demand-created-source:${source.id}`,
    },
  });
  return {
    status: "created" as const,
    created: true,
    demandItemId: item.id,
    sourceId: source.id,
    teamId,
  };
}
