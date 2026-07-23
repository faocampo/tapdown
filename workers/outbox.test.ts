import { describe, expect, it } from "vitest";
import { vi } from "vitest";
import {
  completeOutboxClaim,
  correlationContextForEvent,
  failOutboxClaim,
  processWithConcurrency,
  retryAtForAttempt,
} from "./outbox";

describe("outbox correlation context", () => {
  it("propagates bounded transition correlation fields while retaining authoritative event identity", () => {
    expect(correlationContextForEvent({ id: "event-1", workspace_id: "workspace-authoritative", event_type: "kanban.issue.transitioned", aggregate_id: "issue-authoritative", attempts: 1, lease_owner: "worker-1", payload: { correlationId: "request-1", requestId: "request-1", actorId: "user-1", teamId: "team-1", workflowId: "workflow-1", workspaceId: "spoofed" } })).toEqual({ correlationId: "request-1", requestId: "request-1", actorId: "user-1", teamId: "team-1", workflowId: "workflow-1", outboxEventId: "event-1", aggregateId: "issue-authoritative", workspaceId: "workspace-authoritative" });
  });

  it("drops unbounded or malformed payload fields", () => {
    const invalid = "x".repeat(129);
    expect(correlationContextForEvent({ id: "event-1", workspace_id: "workspace", event_type: "kanban.issue.transitioned", aggregate_id: "issue", attempts: 1, lease_owner: "worker-1", payload: { correlationId: invalid, requestId: "bad value" } })).toMatchObject({ correlationId: undefined, requestId: undefined, workspaceId: "workspace", aggregateId: "issue" });
  });
});

describe("outbox execution lifecycle", () => {
  it("processes a batch with bounded concurrency", async () => {
    let active = 0;
    let maximum = 0;
    await processWithConcurrency([1, 2, 3, 4, 5, 6], 2, async () => {
      active += 1;
      maximum = Math.max(maximum, active);
      await new Promise((resolve) => setTimeout(resolve, 2));
      active -= 1;
    });
    expect(maximum).toBe(2);
  });

  it("attempts every claimed item before reporting an operation failure", async () => {
    const completed: number[] = [];
    await expect(processWithConcurrency([1, 2], 1, async (item) => {
      if (item === 1) throw new Error("lane failed");
      await new Promise((resolve) => setTimeout(resolve, 5));
      completed.push(item);
    })).rejects.toThrow("One or more outbox operations failed.");
    expect(completed).toEqual([2]);
  });

  it("fences completion and failure writes to an unexpired matching lease owner using the database clock", async () => {
    const queryRaw = vi.fn()
      .mockResolvedValueOnce([{ id: "event-1" }])
      .mockResolvedValueOnce([]);
    const prisma = { $queryRaw: queryRaw } as never;

    await expect(completeOutboxClaim(prisma, "event-1", "worker-1")).resolves.toBe(true);
    expect(queryRaw).toHaveBeenCalledTimes(1);

    await expect(failOutboxClaim(
      prisma,
      "event-1",
      "stale-worker",
      "postgresql://worker:secret@db.example/curve token=secret-value",
    )).resolves.toEqual({ status: "dead_letter", updated: false });
    expect(queryRaw).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(queryRaw.mock.calls[1])).not.toContain("secret-value");
  });

  it("uses capped exponential retry until the configured final attempt", () => {
    const now = Date.parse("2026-07-23T12:00:00.000Z");
    expect(retryAtForAttempt(1, 8, now)?.getTime()).toBe(now + 2_000);
    expect(retryAtForAttempt(20, 100, now)?.getTime()).toBe(now + 300_000);
    expect(retryAtForAttempt(8, 8, now)).toBeUndefined();
  });
});
