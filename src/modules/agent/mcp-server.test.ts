import { describe, expect, it } from "vitest";
import { assertMcpScope, assertMcpWorkspace, searchWorkToolInputSchema } from "./mcp-server";
import { createCurveMcpServer } from "./mcp-server";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createView } from "@/modules/work/application/views-runtime";

describe("MCP scope enforcement", () => {
  it("allows read access by default and requires explicit write scope", () => {
    expect(() => assertMcpScope(["work:read"], "work:read")).not.toThrow();
    expect(() => assertMcpScope(["work:read"], "work:write")).toThrowError(expect.objectContaining({ code: "FORBIDDEN" }));
    expect(() => assertMcpScope(["work:read", "work:write"], "work:write")).not.toThrow();
  });

  it("uses the central workspace authorization boundary for every MCP tool", () => {
    const actor = { userId: "user-1", workspaceId: "workspace-1", role: "member" as const, teamIds: ["team-1"] };
    expect(() => assertMcpWorkspace(actor, "workspace-1")).not.toThrow();
    expect(() => assertMcpWorkspace(actor, "workspace-2")).toThrowError(expect.objectContaining({ code: "FORBIDDEN" }));
  });

  it("reuses the bounded workspace-search contract including cursor pagination", () => {
    expect(searchWorkToolInputSchema.parse({
      workspace: "workspace-1",
      query: "  platform  ",
      limit: "10",
      after: "opaque-cursor",
    })).toEqual({
      workspace: "workspace-1",
      query: "platform",
      limit: 10,
      after: "opaque-cursor",
    });
    expect(() => searchWorkToolInputSchema.parse({ workspace: "workspace-1", query: "work", limit: 51 })).toThrow();
  });

  it("retrieves the same canonical saved-view scope through MCP", async () => {
    process.env.KANBAN_PERSISTENCE_MODE = "demo";
    const actor = { userId: "u1", workspaceId: "workspace-curve", role: "manager" as const, teamIds: ["team-web"] };
    const view = await createView(actor, {
      name: "MCP scope",
      entityType: "issue",
      visibility: "team",
      teamId: "team-web",
      definition: {
        version: 1,
        entity: "issue",
        scope: { workspaceId: actor.workspaceId, teamId: "team-web" },
        predicates: [{ field: "priority", operator: "eq", value: "high" }],
        sort: [{ field: "title", direction: "asc" }],
        layout: "list",
        visibleFields: [],
        density: "comfortable",
      },
    }, crypto.randomUUID());
    const server = createCurveMcpServer(actor);
    const client = new Client({ name: "curve-test", version: "1.0.0" }, { capabilities: {} });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
    const tools = await client.listTools();
    expect(tools.tools.map(({ name }) => name)).toContain("get_saved_view_scope");
    const result = await client.callTool({ name: "get_saved_view_scope", arguments: { workspace: actor.workspaceId, viewId: view.id } }) as { content: unknown[] };
    const block = result.content[0] as { type: "text"; text: string };
    expect(JSON.parse(block.text)).toMatchObject({ view: { id: view.id }, issueIds: ["issue-6", "issue-12"], total: 2 });
    await Promise.all([client.close(), server.close()]);
  });

  it("does not expose customer evidence through broad MCP tools", async () => {
    process.env.KANBAN_PERSISTENCE_MODE = "demo";
    const actor = { userId: "u1", workspaceId: "workspace-curve", role: "manager" as const, teamIds: ["team-web"] };
    const server = createCurveMcpServer(actor);
    const client = new Client({ name: "curve-privacy-test", version: "1.0.0" }, { capabilities: {} });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
    const tools = await client.listTools();
    const names = tools.tools.map(({ name }) => name);
    expect(names.some((name) => name.includes("customer") || name.includes("evidence"))).toBe(false);
    const result = await client.callTool({ name: "search_work", arguments: { workspace: actor.workspaceId, query: "Restricted commercial terms", limit: 20 } }) as { content: unknown[] };
    const block = result.content[0] as { type: "text"; text: string };
    expect(block.text).not.toContain("Restricted commercial terms must stay in the evidence ledger.");
    await Promise.all([client.close(), server.close()]);
  });
});
