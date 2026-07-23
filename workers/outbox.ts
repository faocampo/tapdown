import { Prisma, type PrismaClient } from "@/generated/prisma/client";
import { getPrisma } from "@/lib/db";
import { runWithDbRequestContext } from "@/lib/db-context";
import { processJob, type Job, type JobContext } from "./index";
import { sanitizeWorkerDiagnostic } from "./diagnostics";

export interface ClaimedEvent {
  id: string;
  workspace_id: string;
  event_type: string;
  aggregate_id: string;
  payload: unknown;
  attempts: number;
  lease_owner: string | null;
}

export type OutboxPollOptions = {
  batchSize?: number;
  concurrency?: number;
  leaseSeconds?: number;
  maxAttempts?: number;
  prisma?: PrismaClient;
  logger?: (payload: Record<string, unknown>) => void;
};

type CorrelationPayload = { correlationId?: unknown; requestId?: unknown; actorId?: unknown; teamId?: unknown; workflowId?: unknown };
type CorrelationContext = { correlationId?: string; requestId?: string; actorId?: string; teamId?: string; workflowId?: string; outboxEventId: string; aggregateId: string; workspaceId: string };

function boundedIdentifier(value: unknown) {
  return typeof value === "string" && /^[a-zA-Z0-9_.:-]{1,128}$/.test(value) ? value : undefined;
}

/** Builds log/checkpoint context from the durable event; workspace and aggregate IDs are never read from the payload. */
export function correlationContextForEvent(event: ClaimedEvent): CorrelationContext {
  const payload = event.payload && typeof event.payload === "object" && !Array.isArray(event.payload) ? event.payload as CorrelationPayload : {};
  const correlationId = boundedIdentifier(payload.correlationId) ?? boundedIdentifier(payload.requestId);
  return {
    correlationId,
    requestId: boundedIdentifier(payload.requestId),
    actorId: boundedIdentifier(payload.actorId),
    teamId: boundedIdentifier(payload.teamId),
    workflowId: boundedIdentifier(payload.workflowId),
    outboxEventId: event.id,
    aggregateId: event.aggregate_id,
    workspaceId: event.workspace_id,
  };
}

export function retryAtForAttempt(attempt: number, maximumAttempts: number, now = Date.now()) {
  if (attempt >= maximumAttempts) return undefined;
  return new Date(now + Math.min(300_000, 1_000 * 2 ** Math.max(0, attempt)));
}

export async function completeOutboxClaim(prisma: PrismaClient, eventId: string, leaseOwner: string) {
  const result = await prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    update public.outbox_events
    set status = 'completed',
        processed_at = now(),
        leased_until = null,
        lease_owner = null
    where id = ${eventId}::uuid
      and status = 'processing'
      and lease_owner = ${leaseOwner}
      and leased_until > now()
    returning id::text
  `);
  return result.length === 1;
}

export async function failOutboxClaim(prisma: PrismaClient, eventId: string, leaseOwner: string, error: unknown, retryAt?: Date) {
  const status = retryAt ? "pending" as const : "dead_letter" as const;
  const diagnostic = sanitizeWorkerDiagnostic(error);
  const result = await prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    update public.outbox_events
    set status = ${status},
        last_error = ${diagnostic},
        available_at = ${retryAt ?? new Date()},
        leased_until = null,
        lease_owner = null
    where id = ${eventId}::uuid
      and status = 'processing'
      and lease_owner = ${leaseOwner}
      and leased_until > now()
    returning id::text
  `);
  return { status, updated: result.length === 1 };
}

export async function processWithConcurrency<T>(items: readonly T[], concurrency: number, operation: (item: T, index: number) => Promise<void>) {
  let nextIndex = 0;
  const failures: unknown[] = [];
  const runner = async () => {
    while (nextIndex < items.length) {
      const index = nextIndex;
      nextIndex += 1;
      try {
        await operation(items[index]!, index);
      } catch (error) {
        failures.push(error);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(Math.max(1, concurrency), items.length) }, () => runner()));
  if (failures.length) throw new AggregateError(failures, "One or more outbox operations failed.");
}

async function processClaimedEvent(event: ClaimedEvent, input: { workerId: string; maximumAttempts: number; prisma: PrismaClient; logger: (payload: Record<string, unknown>) => void }) {
  const { workerId, maximumAttempts, prisma } = input;
  const correlation = correlationContextForEvent(event);
  const log = (payload: Record<string, unknown>) => input.logger({ ...payload, worker_id: workerId, correlation_id: correlation.correlationId, request_id: correlation.requestId, actor_id: correlation.actorId, workspace_id: correlation.workspaceId, aggregate_id: correlation.aggregateId, outbox_event_id: correlation.outboxEventId });
  if (event.lease_owner !== workerId) {
    log({ event: "outbox_lease_owner_mismatch", claimed_owner: event.lease_owner });
    return;
  }
  await runWithDbRequestContext({ workspaceId: event.workspace_id }, async () => {
    // Worker claims are set from the server-owned outbox row, never from a
    // browser payload. AsyncLocalStorage isolates the workspace for concurrent jobs.
    const correlation = correlationContextForEvent(event);
    const log = (payload: Record<string, unknown>) => input.logger({ ...payload, worker_id: workerId, correlation_id: correlation.correlationId, request_id: correlation.requestId, actor_id: correlation.actorId, workspace_id: correlation.workspaceId, aggregate_id: correlation.aggregateId, outbox_event_id: correlation.outboxEventId });
    const context: JobContext = {
      log,
      maxAttempts: maximumAttempts,
      markCompleted: async (id) => {
        const completed = await completeOutboxClaim(prisma, id, workerId);
        log({ event: completed ? "outbox_completed" : "outbox_completion_fenced", worker_job_id: id });
      },
      markFailed: async (id, error, retryAt) => {
        const result = await failOutboxClaim(prisma, id, workerId, error, retryAt);
        log({ event: result.updated ? "outbox_failed" : "outbox_failure_fenced", worker_job_id: id, outcome: result.status });
      },
      enqueue: async (job) => { await prisma.outboxEvent.upsert({ where: { deduplicationKey: job.id }, update: {}, create: { workspaceId: job.workspaceId, eventType: job.type, aggregateType: "worker_job", aggregateId: job.id, payload: JSON.parse(JSON.stringify(job.payload)) as Prisma.InputJsonValue, deduplicationKey: job.id } }); },
    };
    try {
      await processJob({ id: event.id, type: event.event_type, attempt: event.attempts, workspaceId: event.workspace_id, payload: event.payload } satisfies Job, context);
    } catch (error) {
      await context.markFailed(event.id, sanitizeWorkerDiagnostic(error), retryAtForAttempt(event.attempts, maximumAttempts));
    }
  });
}

export async function pollOutboxOnce(workerId: string, options: OutboxPollOptions = {}) {
  const prisma = options.prisma ?? getPrisma();
  const batchSize = Math.max(1, Math.min(options.batchSize ?? 50, 500));
  const concurrency = Math.max(1, Math.min(options.concurrency ?? 5, 50));
  const leaseSeconds = Math.max(5, Math.min(options.leaseSeconds ?? 60, 900));
  const maxAttempts = Math.max(1, Math.min(options.maxAttempts ?? 8, 100));
  const logger = options.logger ?? ((payload: Record<string, unknown>) => console.info(JSON.stringify(payload)));
  const events = await prisma.$queryRaw<ClaimedEvent[]>(Prisma.sql`select * from public.claim_outbox_events(${workerId}, ${batchSize}, ${leaseSeconds}, ${maxAttempts})`);
  await processWithConcurrency(events, concurrency, (event) => processClaimedEvent(event, { workerId, maximumAttempts: maxAttempts, prisma, logger }));
  return events.length;
}
