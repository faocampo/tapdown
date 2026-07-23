import { describe, expect, it, vi } from "vitest";
import { findValidIdempotencyReplay, idempotencyRetentionUntil } from "./idempotency";
import type { Prisma } from "@/generated/prisma/client";

const scope = { workspaceId: "11111111-1111-4111-8111-111111111111", actorId: "22222222-2222-4222-8222-222222222222", keyHash: "hash" };

function transactionClient(row: unknown) {
  const findUnique = vi.fn(async () => row);
  const remove = vi.fn(async () => ({ count: 1 }));
  return { client: { idempotencyKey: { findUnique, deleteMany: remove } } as unknown as Prisma.TransactionClient, findUnique, remove };
}

describe("idempotency replay retention", () => {
  it("returns an unexpired replay without deleting it", async () => {
    const { client, remove } = transactionClient({ id: "row", expiresAt: new Date(Date.now() + 10_000) });
    await expect(findValidIdempotencyReplay(client, scope)).resolves.toMatchObject({ id: "row" });
    expect(remove).not.toHaveBeenCalled();
  });

  it("deletes and ignores an expired replay so the command key can be reused", async () => {
    const { client, remove } = transactionClient({ id: "row", expiresAt: new Date(Date.now() - 10_000) });
    await expect(findValidIdempotencyReplay(client, scope)).resolves.toBeNull();
    expect(remove).toHaveBeenCalledWith({ where: { id: "row" } });
  });

  it("calculates a bounded retention deadline", () => {
    const now = new Date("2026-01-01T00:00:00.000Z");
    expect(idempotencyRetentionUntil(now, 60_000).toISOString()).toBe("2026-01-01T00:01:00.000Z");
  });
});
