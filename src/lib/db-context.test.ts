import { describe, expect, it, vi } from "vitest";
import type { PoolClient } from "pg";
import { getDbRequestContext, resetDbRequestContextForTests, rlsClaimsForTests, runWithDbRequestContext, wrapPoolClientForRls } from "./db-context";

function fakeClient() {
  const calls: unknown[] = [];
  const query = vi.fn(async (input: unknown) => {
    calls.push(input);
    return { rows: [], rowCount: 0, command: "SELECT", oid: 0, fields: [] };
  });
  return { client: wrapPoolClientForRls({ query } as unknown as PoolClient), calls, query };
}

describe("database RLS request context", () => {
  it("serializes only server-derived actor and workspace claims", () => {
    expect(rlsClaimsForTests({ userId: "11111111-1111-4111-8111-111111111111", workspaceId: "22222222-2222-4222-8222-222222222222" })).toBe(JSON.stringify({ sub: "11111111-1111-4111-8111-111111111111", app_metadata: { workspace_id: "22222222-2222-4222-8222-222222222222" } }));
  });

  it("sets and clears claims for an ordinary pooled query", async () => {
    const { client, calls } = fakeClient();
    await runWithDbRequestContext({ userId: "11111111-1111-4111-8111-111111111111", workspaceId: "22222222-2222-4222-8222-222222222222" }, async () => {
      expect(getDbRequestContext()?.workspaceId).toBe("22222222-2222-4222-8222-222222222222");
      await client.query("select 1");
    });
    expect(calls).toHaveLength(3);
    expect(calls[0]).toMatchObject({ text: expect.stringContaining("request.workspace_id") });
    expect(calls[1]).toBe("select 1");
    expect(calls[2]).toMatchObject({ text: expect.stringContaining("set_config('request.jwt.claims', '', false)") });
    resetDbRequestContextForTests();
  });

  it("keeps claims transaction-local until commit and clears them afterward", async () => {
    const { client, calls } = fakeClient();
    await runWithDbRequestContext({ userId: "11111111-1111-4111-8111-111111111111", workspaceId: "22222222-2222-4222-8222-222222222222" }, async () => {
      await client.query("BEGIN");
      await client.query("select count(*) from issues");
      await client.query("COMMIT");
    });
    expect(calls).toHaveLength(5);
    expect(calls[0]).toBe("BEGIN");
    expect(calls[1]).toMatchObject({ text: expect.stringContaining("request.workspace_id") });
    expect(calls[2]).toBe("select count(*) from issues");
    expect(calls[3]).toBe("COMMIT");
    expect(calls[4]).toMatchObject({ text: expect.stringContaining("set_config('request.jwt.claims', '', false)") });
    resetDbRequestContextForTests();
  });
});
