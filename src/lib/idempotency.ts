import { Prisma } from "@/generated/prisma/client";

type IdempotencyScope = {
  workspaceId: string;
  actorId: string;
  keyHash: string;
};

/**
 * Returns a replay only while its server-defined retention window is active.
 * Expired rows are removed in the same transaction so the unique command key
 * can be safely reused without an unbounded idempotency table.
 */
export async function findValidIdempotencyReplay(tx: Prisma.TransactionClient, scope: IdempotencyScope) {
  const row = await tx.idempotencyKey.findUnique({ where: { workspaceId_actorId_keyHash: scope } });
  if (!row) return null;
  const now = new Date();
  if (row.expiresAt <= now) {
    // deleteMany is intentionally idempotent when concurrent requests race to
    // retire the same expired row.
    await tx.idempotencyKey.deleteMany({ where: { id: row.id } });
    return null;
  }
  return row;
}

export function idempotencyRetentionUntil(now = new Date(), retentionMs = 86_400_000) {
  return new Date(now.getTime() + retentionMs);
}
