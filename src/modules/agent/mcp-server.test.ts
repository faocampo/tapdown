import { describe, expect, it } from "vitest";
import { assertMcpScope } from "./mcp-server";

describe("MCP scope enforcement", () => {
  it("allows read access by default and requires explicit write scope", () => {
    expect(() => assertMcpScope(["work:read"], "work:read")).not.toThrow();
    expect(() => assertMcpScope(["work:read"], "work:write")).toThrowError(expect.objectContaining({ code: "FORBIDDEN" }));
    expect(() => assertMcpScope(["work:read", "work:write"], "work:write")).not.toThrow();
  });
});
