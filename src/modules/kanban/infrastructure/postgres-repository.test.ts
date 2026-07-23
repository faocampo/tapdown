import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ getPrisma: vi.fn() }));

import { assertActiveWorkspaceMembers } from "./postgres-repository";

describe("tenant-scoped Kanban references", () => {
  it("accepts only active members from the requested workspace", async () => {
    const client = { membership: { findMany: vi.fn().mockResolvedValue([{ userId: "user-a" }, { userId: "user-b" }]) } };
    await expect(assertActiveWorkspaceMembers(client, "workspace-a", ["user-a", "user-b", "user-a"], "Cadence participants")).resolves.toBeUndefined();
    expect(client.membership.findMany).toHaveBeenCalledWith({
      where: { workspaceId: "workspace-a", userId: { in: ["user-a", "user-b"] }, status: "active" },
      select: { userId: true },
    });
  });

  it("rejects a participant or owner outside the workspace", async () => {
    const client = { membership: { findMany: vi.fn().mockResolvedValue([{ userId: "user-a" }]) } };
    await expect(assertActiveWorkspaceMembers(client, "workspace-a", ["user-a", "user-b"], "Experiment owner")).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});
