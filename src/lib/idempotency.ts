import { Prisma } from "@/generated/prisma/client";
import { recordSecurityEvent } from "@/lib/observability";

type IdempotencyScope = {
  workspaceId: string;
  actorId: string;
  keyHash: string;
};

type CommandEnvelope = {
  rawKeyHash: string;
  actorId: string;
  workspaceId: string;
  action: string;
  resourceId: string;
  payloadHash: string;
  responseStatus: number;
};

function fromHex(value: string) {
  return Buffer.from(value, "hex").toString("utf8");
}

export function decodeCommandEnvelope(value: string): CommandEnvelope | null {
  const parts = value.split(":");
  if (parts.length !== 8 || parts[0] !== "ci1") return null;
  const responseStatus = Number(parts[7]);
  if (
    !/^[a-f0-9]{64}$/.test(parts[1]!)
    || !parts[2]
    || !parts[3]
    || !/^[a-f0-9]*$/.test(parts[4]!)
    || !/^[a-f0-9]*$/.test(parts[5]!)
    || !/^[a-f0-9]{64}$/.test(parts[6]!)
    || !Number.isInteger(responseStatus)
    || responseStatus < 100
    || responseStatus > 599
  ) return null;
  return {
    rawKeyHash: parts[1]!,
    actorId: parts[2]!,
    workspaceId: parts[3]!,
    action: fromHex(parts[4]!),
    resourceId: fromHex(parts[5]!),
    payloadHash: parts[6]!,
    responseStatus,
  };
}

function conflict(message: string, reason: string): never {
  recordSecurityEvent("idempotency_conflict", { reason });
  throw Object.assign(new Error(message), { code: "IDEMPOTENCY_CONFLICT", details: { reason } });
}

/**
 * Returns a replay only while its server-defined retention window is active.
 * Expired rows are removed in the same transaction so the unique command key
 * can be safely reused without an unbounded idempotency table.
 */
export async function findValidIdempotencyReplay(tx: Prisma.TransactionClient, scope: IdempotencyScope) {
  const envelope = decodeCommandEnvelope(scope.keyHash);
  if (envelope && (envelope.actorId !== scope.actorId || envelope.workspaceId !== scope.workspaceId)) {
    conflict("The idempotency key scope does not match the authenticated command.", "caller_scope_mismatch");
  }

  const lookupKey = envelope?.rawKeyHash ?? scope.keyHash;
  // All commands using one raw key serialize before reading or mutating. This
  // closes the check-then-write race without retaining an in-progress row.
  await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${lookupKey}, 0))`);
  const row = envelope
    ? await tx.idempotencyKey.findUnique({ where: { keyHash: lookupKey } })
    : await tx.idempotencyKey.findFirst({ where: { workspaceId: scope.workspaceId, actorId: scope.actorId, keyHash: lookupKey } });
  if (!row) return null;
  const now = new Date();
  if (row.expiresAt <= now) {
    // deleteMany is intentionally idempotent when concurrent requests race to
    // retire the same expired row.
    await tx.idempotencyKey.deleteMany({ where: { id: row.id } });
    return null;
  }

  if (envelope) {
    if (row.workspaceId !== envelope.workspaceId) conflict("The idempotency key belongs to another workspace.", "workspace_mismatch");
    if (row.actorId !== envelope.actorId) conflict("The idempotency key belongs to another actor.", "actor_mismatch");
    if (row.action !== envelope.action) conflict("The idempotency key was already used for another action.", "action_mismatch");
    if (row.resourceId !== envelope.resourceId) conflict("The idempotency key was already used for another resource.", "resource_mismatch");
    if (row.scopePayloadHash !== envelope.payloadHash) conflict("The idempotency key was already used with a different payload.", "payload_mismatch");
    if (row.responseStatus !== envelope.responseStatus) conflict("The idempotency key was already used with a different response contract.", "response_status_mismatch");
  }
  if (row.state === "pending") conflict("The original idempotent command is still in progress.", "in_progress");
  if (row.state === "failed") conflict("The original idempotent command failed and cannot be replayed.", "failed");
  return row;
}

export function idempotencyRetentionUntil(now = new Date(), retentionMs = 86_400_000) {
  return new Date(now.getTime() + retentionMs);
}
