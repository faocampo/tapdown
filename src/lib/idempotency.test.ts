import { describe, expect, it, vi } from "vitest";
import { scopedIdempotencyKey } from "./api";
import { decodeCommandEnvelope, findValidIdempotencyReplay, idempotencyRetentionUntil } from "./idempotency";
import type { Prisma } from "@/generated/prisma/client";

const workspaceId = "11111111-1111-4111-8111-111111111111";
const actorId = "22222222-2222-4222-8222-222222222222";
const command = {
  actorId,
  workspaceId,
  action: "issue.transition",
  resourceId: "33333333-3333-4333-8333-333333333333",
  payload: { toStateId: "44444444-4444-4444-8444-444444444444" },
};
const commandKey = scopedIdempotencyKey("command-1", command);
const envelope = decodeCommandEnvelope(commandKey)!;
const scope = { workspaceId, actorId, keyHash: commandKey };

function transactionClient(row: unknown) {
  const findUnique = vi.fn(async () => row);
  const findFirst = vi.fn(async () => row);
  const remove = vi.fn(async () => ({ count: 1 }));
  const executeRaw = vi.fn(async () => 1);
  return { client: { $executeRaw: executeRaw, idempotencyKey: { findUnique, findFirst, deleteMany: remove } } as unknown as Prisma.TransactionClient, findUnique, findFirst, remove, executeRaw };
}

describe("idempotency replay retention", () => {
  it("returns an unexpired replay without deleting it", async () => {
    const { client, remove, executeRaw } = transactionClient({
      id: "row",
      workspaceId,
      actorId,
      keyHash: envelope.rawKeyHash,
      action: envelope.action,
      resourceId: envelope.resourceId,
      payloadHash: "legacy-payload-hash",
      scopePayloadHash: envelope.payloadHash,
      responseStatus: 200,
      state: "completed",
      expiresAt: new Date(Date.now() + 10_000),
    });
    await expect(findValidIdempotencyReplay(client, scope)).resolves.toMatchObject({ id: "row" });
    expect(remove).not.toHaveBeenCalled();
    expect(executeRaw).toHaveBeenCalledOnce();
  });

  it("deletes and ignores an expired replay so the command key can be reused", async () => {
    const { client, remove } = transactionClient({
      id: "row",
      workspaceId,
      actorId,
      keyHash: envelope.rawKeyHash,
      action: envelope.action,
      resourceId: envelope.resourceId,
      payloadHash: "legacy-payload-hash",
      scopePayloadHash: envelope.payloadHash,
      responseStatus: 200,
      state: "completed",
      expiresAt: new Date(Date.now() - 10_000),
    });
    await expect(findValidIdempotencyReplay(client, scope)).resolves.toBeNull();
    expect(remove).toHaveBeenCalledWith({ where: { id: "row" } });
  });

  it.each([
    ["actorId", "55555555-5555-4555-8555-555555555555", "actor_mismatch"],
    ["workspaceId", "66666666-6666-4666-8666-666666666666", "workspace_mismatch"],
    ["action", "issue.delete", "action_mismatch"],
    ["resourceId", "77777777-7777-4777-8777-777777777777", "resource_mismatch"],
    ["scopePayloadHash", "f".repeat(64), "payload_mismatch"],
    ["responseStatus", 201, "response_status_mismatch"],
  ] as const)("rejects a replay whose %s differs", async (field, value, reason) => {
    const row = {
      id: "row",
      workspaceId,
      actorId,
      keyHash: envelope.rawKeyHash,
      action: envelope.action,
      resourceId: envelope.resourceId,
      payloadHash: "legacy-payload-hash",
      scopePayloadHash: envelope.payloadHash,
      responseStatus: 200,
      state: "completed",
      expiresAt: new Date(Date.now() + 10_000),
      [field]: value,
    };
    const { client } = transactionClient(row);
    await expect(findValidIdempotencyReplay(client, scope)).rejects.toMatchObject({ code: "IDEMPOTENCY_CONFLICT", details: { reason } });
  });

  it.each(["pending", "failed"] as const)("returns a deterministic conflict for %s records", async (state) => {
    const { client } = transactionClient({
      id: "row",
      workspaceId,
      actorId,
      keyHash: envelope.rawKeyHash,
      action: envelope.action,
      resourceId: envelope.resourceId,
      payloadHash: "legacy-payload-hash",
      scopePayloadHash: envelope.payloadHash,
      responseStatus: 200,
      state,
      expiresAt: new Date(Date.now() + 10_000),
    });
    await expect(findValidIdempotencyReplay(client, scope)).rejects.toMatchObject({ code: "IDEMPOTENCY_CONFLICT", details: { reason: state === "pending" ? "in_progress" : "failed" } });
  });

  it("calculates a bounded retention deadline", () => {
    const now = new Date("2026-01-01T00:00:00.000Z");
    expect(idempotencyRetentionUntil(now, 60_000).toISOString()).toBe("2026-01-01T00:01:00.000Z");
  });
});
