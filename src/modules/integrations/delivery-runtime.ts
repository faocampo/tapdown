import { createHash } from "node:crypto";
import { Prisma } from "@/generated/prisma/client";
import { getPrisma } from "@/lib/db";
import { findValidIdempotencyReplay, idempotencyRetentionUntil } from "@/lib/idempotency";
import type { TransitionActor } from "@/modules/kanban/domain/types";
import { slackDeliveryPayloadSchema } from "./contracts";

type DeliveryJob = { id: string; attempt: number; workspaceId: string; payload: unknown };
type SlackResponse = { ok?: boolean; error?: string; ts?: string };

export class DeliveryError extends Error {
  constructor(
    message: string,
    readonly errorClass: string,
    readonly retryable: boolean,
    readonly retryAfterSeconds = 0,
  ) {
    super(message);
    this.name = "DeliveryError";
  }
}

function destinationHash(channelId: string, threadTs?: string) {
  return createHash("sha256").update(`${channelId}:${threadTs ?? ""}`).digest("hex");
}

function responseFailure(status: number, response: SlackResponse, retryAfter: string | null) {
  const providerError = typeof response.error === "string" ? response.error.slice(0, 120) : undefined;
  const retryAfterSeconds = Math.max(1, Math.min(3_600, Number(retryAfter ?? 0) || 0));
  if (status === 429 || providerError === "ratelimited") {
    return new DeliveryError("Slack rate limited the delivery.", "rate_limited", true, retryAfterSeconds);
  }
  if (status >= 500 || providerError === "internal_error" || providerError === "fatal_error") {
    return new DeliveryError("Slack could not accept the delivery.", "provider_5xx", true);
  }
  if (status >= 400) return new DeliveryError("Slack rejected the delivery.", "provider_4xx", false);
  return new DeliveryError("Slack returned an unsuccessful delivery result.", providerError ? `slack_${providerError}` : "provider_rejected", false);
}

async function updateFailure(
  job: DeliveryJob,
  integrationId: string,
  error: DeliveryError,
  maximumAttempts: number,
  delivery?: { channelId: string; threadTs?: string; outcome: string },
) {
  const prisma = getPrisma();
  const retryAt = error.retryable && job.attempt < maximumAttempts
    ? new Date(Date.now() + Math.max(1_000, error.retryAfterSeconds * 1_000))
    : null;
  const terminal = !retryAt;
  await prisma.$transaction([
    prisma.integrationDeliveryReceipt.upsert({
      where: { outboxEventId: job.id },
      create: {
        workspaceId: job.workspaceId,
        integrationId,
        outboxEventId: job.id,
        provider: "slack",
        destinationHash: delivery ? destinationHash(delivery.channelId, delivery.threadTs) : createHash("sha256").update("unavailable").digest("hex"),
        outcome: delivery?.outcome ?? "unknown",
        responseClass: error.errorClass,
        status: terminal ? "dead_letter" : "failed",
        attempts: job.attempt,
        retryAt,
        deadLetterAt: terminal ? new Date() : null,
        lastErrorClass: error.errorClass,
      },
      update: {
        responseClass: error.errorClass,
        status: terminal ? "dead_letter" : "failed",
        attempts: job.attempt,
        retryAt,
        deadLetterAt: terminal ? new Date() : null,
        lastErrorClass: error.errorClass,
      },
    }),
    prisma.integration.update({
      where: { id: integrationId },
      data: { lastFailureAt: new Date(), lastErrorClass: error.errorClass },
    }),
  ]);
}

export async function deliverSlackOutboxJob(
  job: DeliveryJob,
  maximumAttempts: number,
  send: typeof fetch = fetch,
) {
  if (process.env.KANBAN_PERSISTENCE_MODE !== "postgres") {
    return { outcome: "persistence_disabled", responseClass: "disabled", providerMessageId: null };
  }
  const payload = slackDeliveryPayloadSchema.parse(job.payload);
  const prisma = getPrisma();
  const integration = await prisma.integration.findFirst({
    where: { workspaceId: job.workspaceId, provider: "slack", status: "active" },
    select: { id: true },
  });
  if (!integration) throw new DeliveryError("No active Slack integration is configured.", "configuration_missing", false);
  const token = process.env.SLACK_BOT_TOKEN;
  if (!token) {
    const error = new DeliveryError("Slack delivery credentials are not configured.", "credentials_missing", false);
    await updateFailure(job, integration.id, error, maximumAttempts, payload);
    throw error;
  }

  await prisma.integrationDeliveryReceipt.upsert({
    where: { outboxEventId: job.id },
    create: {
      workspaceId: job.workspaceId,
      integrationId: integration.id,
      outboxEventId: job.id,
      provider: "slack",
      destinationHash: destinationHash(payload.channelId, payload.threadTs),
      outcome: payload.outcome,
      status: "processing",
      attempts: job.attempt,
    },
    update: {
      status: "processing",
      attempts: job.attempt,
      retryAt: null,
      deadLetterAt: null,
      lastErrorClass: null,
    },
  });

  let response: Response;
  let result: SlackResponse = {};
  try {
    response = await send("https://slack.com/api/chat.postMessage", {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json; charset=utf-8",
      },
      body: JSON.stringify({
        channel: payload.channelId,
        text: payload.text,
        thread_ts: payload.threadTs,
        unfurl_links: false,
        unfurl_media: false,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    result = await response.json() as SlackResponse;
  } catch {
    const error = new DeliveryError("Slack delivery encountered a network error.", "network_error", true);
    await updateFailure(job, integration.id, error, maximumAttempts, payload);
    throw error;
  }

  if (!response.ok || result.ok !== true) {
    const error = responseFailure(response.status, result, response.headers.get("retry-after"));
    await updateFailure(job, integration.id, error, maximumAttempts, payload);
    throw error;
  }

  const deliveredAt = new Date();
  await prisma.$transaction([
    prisma.integrationDeliveryReceipt.update({
      where: { outboxEventId: job.id },
      data: {
        responseClass: "accepted",
        providerMessageId: typeof result.ts === "string" ? result.ts.slice(0, 240) : null,
        status: "delivered",
        attempts: job.attempt,
        retryAt: null,
        deliveredAt,
        deadLetterAt: null,
        lastErrorClass: null,
      },
    }),
    prisma.integration.update({
      where: { id: integration.id },
      data: { lastSuccessAt: deliveredAt, lastFailureAt: null, lastErrorClass: null },
    }),
  ]);
  return {
    outcome: payload.outcome,
    responseClass: "accepted",
    providerMessageId: typeof result.ts === "string" ? result.ts.slice(0, 240) : null,
  };
}

export async function replayIntegrationDelivery(
  actor: TransitionActor,
  integrationId: string,
  deliveryId: string,
  requestId: string,
  idempotencyKey?: string,
) {
  if (actor.role === "member") throw Object.assign(new Error("A manager or administrator is required to replay integration deliveries."), { code: "FORBIDDEN" });
  if (process.env.KANBAN_PERSISTENCE_MODE !== "postgres") return { status: "persistence_disabled", deliveryId } as const;
  const prisma = getPrisma();
  return prisma.$transaction(async (tx) => {
    const payloadHash = createHash("sha256").update(JSON.stringify({ integrationId, deliveryId })).digest("hex");
    if (idempotencyKey) {
      const replay = await findValidIdempotencyReplay(tx, { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: idempotencyKey });
      if (replay) {
        if (replay.payloadHash !== payloadHash) throw Object.assign(new Error("The idempotency key was already used with a different request."), { code: "CONFLICT" });
        return JSON.parse(JSON.stringify(replay.response));
      }
    }
    const receipt = await tx.integrationDeliveryReceipt.findFirst({
      where: { id: deliveryId, integrationId, workspaceId: actor.workspaceId },
      select: { id: true, status: true, attempts: true, outboxEventId: true },
    });
    if (!receipt) throw Object.assign(new Error("Integration delivery was not found."), { code: "NOT_FOUND" });
    if (receipt.status !== "failed" && receipt.status !== "dead_letter") {
      throw Object.assign(new Error("Only failed or dead-letter deliveries can be replayed."), { code: "CONFLICT" });
    }
    const original = await tx.outboxEvent.findFirst({
      where: { id: receipt.outboxEventId, workspaceId: actor.workspaceId, eventType: "slack.delivery" },
      select: { aggregateType: true, aggregateId: true, payload: true },
    });
    if (!original) throw Object.assign(new Error("The original delivery payload is unavailable for replay."), { code: "CONFLICT" });
    const replayKey = `delivery-replay:${receipt.id}:${receipt.attempts + 1}`;
    const outbox = await tx.outboxEvent.upsert({
      where: { deduplicationKey: replayKey },
      update: {},
      create: {
        workspaceId: actor.workspaceId,
        eventType: "slack.delivery",
        aggregateType: original.aggregateType,
        aggregateId: original.aggregateId,
        payload: original.payload as Prisma.InputJsonValue,
        deduplicationKey: replayKey,
      },
    });
    const response = { status: "queued" as const, deliveryId: receipt.id, replayOutboxEventId: outbox.id };
    await tx.activity.create({
      data: {
        workspaceId: actor.workspaceId,
        actorId: actor.userId,
        eventType: "integration.delivery.replayed",
        newValue: { integrationId, deliveryId: receipt.id, replayOutboxEventId: outbox.id },
        requestId,
      },
    });
    await tx.auditEvent.create({
      data: {
        workspaceId: actor.workspaceId,
        actorId: actor.userId,
        action: "integration.delivery.replayed",
        resourceType: "integration_delivery",
        resourceId: receipt.id,
        requestId,
        metadata: { integrationId, replayOutboxEventId: outbox.id },
      },
    });
    if (idempotencyKey) {
      await tx.idempotencyKey.create({
        data: {
          workspaceId: actor.workspaceId,
          actorId: actor.userId,
          keyHash: idempotencyKey,
          payloadHash,
          response: response as Prisma.InputJsonValue,
          responseStatus: 202,
          expiresAt: idempotencyRetentionUntil(),
        },
      });
    }
    return response;
  });
}
