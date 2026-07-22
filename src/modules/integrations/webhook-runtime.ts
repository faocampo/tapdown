import { createHash } from "node:crypto";
import { Prisma } from "@/generated/prisma/client";
import { getPrisma } from "@/lib/db";
import type { TransitionActor } from "@/modules/kanban/domain/types";

type WebhookInput = { provider: "gitlab" | "slack"; workspaceId: string; providerEventId: string; payload: unknown; normalized: Record<string, unknown>; requestId: string };

function unavailable(message: string): never { throw Object.assign(new Error(message), { code: "CONFIGURATION_INVALID" }); }

export async function persistWebhookEvent(input: WebhookInput) {
  if (process.env.KANBAN_PERSISTENCE_MODE !== "postgres") return { status: "persistence_disabled", providerEventId: input.providerEventId } as const;
  if (!input.workspaceId) unavailable("Webhook workspace routing is not configured.");
  const payloadHash = createHash("sha256").update(JSON.stringify(input.payload)).digest("hex");
  const prisma = getPrisma();
  return prisma.$transaction(async (tx) => {
    const integration = await tx.integration.findFirst({ where: { workspaceId: input.workspaceId, provider: input.provider, status: "active" }, select: { id: true } });
    if (!integration) unavailable(`No active ${input.provider} integration is configured for this workspace.`);
    const existing = await tx.webhookEvent.findUnique({ where: { integrationId_providerEventId: { integrationId: integration.id, providerEventId: input.providerEventId } } });
    if (existing) return { status: "duplicate", providerEventId: input.providerEventId, webhookEventId: existing.id } as const;
    const event = await tx.webhookEvent.create({ data: { integrationId: integration.id, providerEventId: input.providerEventId, payloadHash } });
    await tx.outboxEvent.create({ data: { workspaceId: input.workspaceId, eventType: "integration.webhook.received", aggregateType: "webhook_event", aggregateId: event.id, payload: { provider: input.provider, providerEventId: input.providerEventId, webhookEventId: event.id, normalized: input.normalized } as Prisma.InputJsonValue, deduplicationKey: `webhook:${integration.id}:${input.providerEventId}` } });
    return { status: "accepted", providerEventId: input.providerEventId, webhookEventId: event.id } as const;
  });
}

export async function listIntegrationHealth(actor: TransitionActor) {
  if (process.env.KANBAN_PERSISTENCE_MODE !== "postgres") return [];
  const prisma = getPrisma();
  const integrations = await prisma.integration.findMany({ where: { workspaceId: actor.workspaceId }, select: { id: true, provider: true, status: true, encryptedCredentialRef: true, webhookEvents: { orderBy: { receivedAt: "desc" }, take: 1, select: { status: true, receivedAt: true, processedAt: true } } }, orderBy: { provider: "asc" } });
  return integrations.map((integration) => ({ id: integration.id, provider: integration.provider, status: integration.status, credentialConfigured: Boolean(integration.encryptedCredentialRef), lastWebhook: integration.webhookEvents[0] ? { status: integration.webhookEvents[0].status, receivedAt: integration.webhookEvents[0].receivedAt.toISOString(), processedAt: integration.webhookEvents[0].processedAt?.toISOString() } : null }));
}

export function normalizeGitLabWebhook(payload: Record<string, unknown>) {
  const project = payload.project && typeof payload.project === "object" ? payload.project as Record<string, unknown> : {};
  const object = payload.object_attributes && typeof payload.object_attributes === "object" ? payload.object_attributes as Record<string, unknown> : {};
  const commits = Array.isArray(payload.commits) ? payload.commits : [];
  return { event: String(payload.object_kind ?? payload.event_name ?? "unknown"), projectId: String(project.id ?? ""), projectUrl: typeof project.web_url === "string" ? project.web_url : undefined, issueIdentifiers: typeof object.title === "string" || typeof object.description === "string" ? `${object.title ?? ""} ${object.description ?? ""}`.match(/[A-Z][A-Z0-9]{1,9}-\d+/g) ?? [] : [], mergeRequestId: object.iid ? String(object.iid) : undefined, mergeRequestState: object.state ? String(object.state) : undefined, mergeRequestUrl: typeof object.url === "string" ? object.url : undefined, ref: typeof payload.ref === "string" ? payload.ref : undefined, commitIds: commits.map((commit) => commit && typeof commit === "object" && typeof (commit as Record<string, unknown>).id === "string" ? (commit as Record<string, unknown>).id : "").filter(Boolean).slice(0, 100) };
}

export function normalizeSlackWebhook(payload: Record<string, unknown>) {
  const event = payload.event && typeof payload.event === "object" ? payload.event as Record<string, unknown> : payload;
  const text = typeof event.text === "string" ? event.text : "";
  return { eventId: typeof payload.event_id === "string" ? payload.event_id : undefined, eventType: String(event.type ?? payload.type ?? "unknown"), teamId: typeof payload.team_id === "string" ? payload.team_id : undefined, channelId: typeof event.channel === "string" ? event.channel : undefined, threadId: typeof event.thread_ts === "string" ? event.thread_ts : undefined, userId: typeof event.user === "string" ? event.user : undefined, textHash: createHash("sha256").update(text).digest("hex") };
}
