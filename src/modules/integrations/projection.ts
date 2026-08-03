import { Prisma } from "@/generated/prisma/client";
import {
  normalizedGitLabWebhookSchema,
  normalizedSlackWebhookSchema,
  type NormalizedIntegrationArtifact,
} from "./contracts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{12}$/i;

type ProjectionIssue = { id: string; identifier: string; teamId: string };
type ProjectionInput = {
  workspaceId: string;
  provider: "gitlab" | "slack";
  integrationId: string;
  webhookEventId: string;
  providerEventId: string;
  normalized: Record<string, unknown>;
  config: unknown;
  issues: ProjectionIssue[];
};

function record(value: unknown) {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function mappedUuid(config: unknown, key: string, externalId: string | undefined) {
  if (!externalId) return undefined;
  const mapping = record(record(config)[key]);
  const value = mapping[externalId];
  return typeof value === "string" && UUID.test(value) ? value : undefined;
}

async function upsertArtifact(
  tx: Prisma.TransactionClient,
  input: ProjectionInput,
  artifact: NormalizedIntegrationArtifact,
) {
  const key = {
    workspaceId: input.workspaceId,
    provider: input.provider,
    kind: artifact.kind,
    externalId: artifact.externalId,
  };
  return tx.integrationArtifact.upsert({
    where: { workspaceId_provider_kind_externalId: key },
    create: {
      ...key,
      integrationId: input.integrationId,
      webhookEventId: input.webhookEventId,
      parentExternalId: artifact.parentExternalId,
      repositoryExternalId: artifact.repositoryExternalId,
      ref: artifact.ref,
      status: artifact.status,
      url: artifact.url,
      occurredAt: artifact.occurredAt ? new Date(artifact.occurredAt) : undefined,
      metadata: artifact.metadata as Prisma.InputJsonValue,
    },
    update: {
      integrationId: input.integrationId,
      webhookEventId: input.webhookEventId,
      parentExternalId: artifact.parentExternalId,
      repositoryExternalId: artifact.repositoryExternalId,
      ref: artifact.ref,
      status: artifact.status,
      url: artifact.url,
      occurredAt: artifact.occurredAt ? new Date(artifact.occurredAt) : undefined,
      metadata: artifact.metadata as Prisma.InputJsonValue,
    },
  });
}

export async function persistIntegrationProjection(
  tx: Prisma.TransactionClient,
  input: ProjectionInput,
) {
  let artifactCount = 0;
  let artifactLinkCount = 0;
  let threadAssociationCount = 0;

  if (input.provider === "gitlab") {
    const normalized = normalizedGitLabWebhookSchema.parse(input.normalized);
    const projectTargetId = mappedUuid(input.config, "projectMappings", normalized.projectId);
    const project = projectTargetId
      ? await tx.project.findFirst({ where: { id: projectTargetId, workspaceId: input.workspaceId, archivedAt: null }, select: { id: true } })
      : null;
    for (const candidate of normalized.artifacts) {
      const artifact = await upsertArtifact(tx, input, candidate);
      artifactCount += 1;
      for (const issue of input.issues) {
        await tx.integrationArtifactLink.upsert({
          where: { artifactId_targetType_targetId: { artifactId: artifact.id, targetType: "issue", targetId: issue.id } },
          create: { workspaceId: input.workspaceId, artifactId: artifact.id, targetType: "issue", targetId: issue.id },
          update: {},
        });
        artifactLinkCount += 1;
      }
      if (project) {
        await tx.integrationArtifactLink.upsert({
          where: { artifactId_targetType_targetId: { artifactId: artifact.id, targetType: "project", targetId: project.id } },
          create: { workspaceId: input.workspaceId, artifactId: artifact.id, targetType: "project", targetId: project.id },
          update: {},
        });
        artifactLinkCount += 1;
      }
    }
  } else {
    const normalized = normalizedSlackWebhookSchema.parse(input.normalized);
    if (normalized.channelId && normalized.threadId) {
      for (const issue of input.issues) {
        await tx.slackThreadAssociation.upsert({
          where: {
            workspaceId_integrationId_channelId_threadTs_targetType_targetId: {
              workspaceId: input.workspaceId,
              integrationId: input.integrationId,
              channelId: normalized.channelId,
              threadTs: normalized.threadId,
              targetType: "issue",
              targetId: issue.id,
            },
          },
          create: {
            workspaceId: input.workspaceId,
            integrationId: input.integrationId,
            webhookEventId: input.webhookEventId,
            channelId: normalized.channelId,
            threadTs: normalized.threadId,
            targetType: "issue",
            targetId: issue.id,
            teamId: issue.teamId,
            subscriptionOutcome: "issue_updates",
            lastProviderEventId: input.providerEventId,
          },
          update: {
            webhookEventId: input.webhookEventId,
            teamId: issue.teamId,
            subscriptionOutcome: "issue_updates",
            lastProviderEventId: input.providerEventId,
          },
        });
        threadAssociationCount += 1;
      }
    }
  }

  return { artifactCount, artifactLinkCount, threadAssociationCount };
}

export async function associateSlackDemandThread(
  tx: Prisma.TransactionClient,
  input: {
    workspaceId: string;
    integrationId: string;
    webhookEventId: string;
    providerEventId: string;
    normalized: Record<string, unknown>;
    demandItemId?: string;
    teamId?: string | null;
  },
) {
  if (!input.demandItemId) return false;
  const normalized = normalizedSlackWebhookSchema.parse(input.normalized);
  if (!normalized.channelId || !normalized.threadId) return false;
  await tx.slackThreadAssociation.upsert({
    where: {
      workspaceId_integrationId_channelId_threadTs_targetType_targetId: {
        workspaceId: input.workspaceId,
        integrationId: input.integrationId,
        channelId: normalized.channelId,
        threadTs: normalized.threadId,
        targetType: "demand",
        targetId: input.demandItemId,
      },
    },
    create: {
      workspaceId: input.workspaceId,
      integrationId: input.integrationId,
      webhookEventId: input.webhookEventId,
      channelId: normalized.channelId,
      threadTs: normalized.threadId,
      targetType: "demand",
      targetId: input.demandItemId,
      teamId: input.teamId ?? undefined,
      subscriptionOutcome: "demand_updates",
      lastProviderEventId: input.providerEventId,
    },
    update: {
      webhookEventId: input.webhookEventId,
      teamId: input.teamId ?? undefined,
      subscriptionOutcome: "demand_updates",
      lastProviderEventId: input.providerEventId,
    },
  });
  return true;
}
