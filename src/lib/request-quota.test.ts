import { describe, expect, it, vi } from "vitest";
import type { Prisma } from "@/generated/prisma/client";
import { consumeDurableQuota, enforceActorRequestQuotas, enforceIntegrationRequestQuota } from "./request-quota";

function client(decisions: Array<{ allowed: boolean; remaining: number; retryAfterSeconds: number }>) {
  const query = vi.fn(async (...args: [unknown]) => {
    void args;
    return [decisions.shift()];
  });
  return { value: { $queryRaw: query } as unknown as Prisma.TransactionClient, query };
}

const actor = {
  userId: "22222222-2222-4222-8222-222222222222",
  workspaceId: "11111111-1111-4111-8111-111111111111",
  role: "member" as const,
  teamIds: [],
};

describe("durable request quotas", () => {
  it("uses hashed identities and returns the database decision", async () => {
    const { value, query } = client([{ allowed: true, remaining: 9, retryAfterSeconds: 30 }]);
    await expect(consumeDurableQuota(value, "user", "private-user-id", 10)).resolves.toEqual({
      allowed: true,
      remaining: 9,
      retryAfterSeconds: 30,
    });
    expect(String(query.mock.calls[0]?.[0])).not.toContain("private-user-id");
  });

  it("enforces user before workspace quota and returns safe retry metadata", async () => {
    const { value, query } = client([{ allowed: false, remaining: 0, retryAfterSeconds: 17 }]);
    await expect(enforceActorRequestQuotas(value, actor)).rejects.toMatchObject({
      code: "RATE_LIMITED",
      details: { scope: "user", retryAfterSeconds: 17 },
    });
    expect(query).toHaveBeenCalledOnce();
  });

  it("enforces the workspace quota after an allowed user decision", async () => {
    const { value, query } = client([
      { allowed: true, remaining: 10, retryAfterSeconds: 20 },
      { allowed: false, remaining: 0, retryAfterSeconds: 12 },
    ]);
    await expect(enforceActorRequestQuotas(value, actor)).rejects.toMatchObject({
      code: "RATE_LIMITED",
      details: { scope: "workspace", retryAfterSeconds: 12 },
    });
    expect(query).toHaveBeenCalledTimes(2);
  });

  it("applies an independent integration quota", async () => {
    const { value } = client([{ allowed: false, remaining: 0, retryAfterSeconds: 8 }]);
    await expect(enforceIntegrationRequestQuota(value, actor.workspaceId, "integration-1", 1)).rejects.toMatchObject({
      code: "RATE_LIMITED",
      details: { scope: "integration", retryAfterSeconds: 8 },
    });
  });
});
