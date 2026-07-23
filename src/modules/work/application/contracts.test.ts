import { describe, expect, it } from "vitest";
import { issueListQuerySchema } from "./schemas";
import { curveOpenApiDocument } from "@/modules/kanban/application/openapi";

describe("work query contracts", () => {
  it("normalizes bounded issue list inputs", () => {
    expect(issueListQuerySchema.parse({ pageSize: "25", query: "  navigation  " })).toEqual({ pageSize: 25, query: "navigation" });
    expect(() => issueListQuerySchema.parse({ pageSize: "101" })).toThrow();
  });

  it("publishes the issue query contract and routes", () => {
    const document = curveOpenApiDocument();
    expect(document.paths["/api/v1/issues"]).toEqual(expect.objectContaining({ get: expect.any(Object), post: expect.any(Object) }));
    expect(document.paths["/api/v1/issues/{id}"]).toEqual(expect.objectContaining({ get: expect.any(Object), patch: expect.any(Object) }));
    expect(document.components.schemas).toHaveProperty("IssueListQuery");
  });
});
