import { describe, expect, it } from "vitest";
import { assertMcpScope, assertMcpWorkspace } from "./mcp-server";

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
});
