import { describe, expect, it } from "vitest";
import { initiativeListQuerySchema, issueListQuerySchema, projectListQuerySchema, projectUpdateSchema, workspaceSearchQuerySchema } from "./schemas";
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

  it("normalizes bounded project, initiative, and workspace-search pagination", () => {
    expect(projectListQuerySchema.parse({ pageSize: "25", after: "project-a" })).toEqual({ pageSize: 25, after: "project-a" });
    expect(initiativeListQuerySchema.parse({})).toEqual({ pageSize: 50 });
    expect(workspaceSearchQuerySchema.parse({ query: "  platform  ", pageSize: "10" })).toEqual({ query: "platform", pageSize: 10 });
    expect(() => workspaceSearchQuerySchema.parse({ query: "", pageSize: 10 })).toThrow();
    expect(() => workspaceSearchQuerySchema.parse({ query: "work", pageSize: 51 })).toThrow();
  });

  it("publishes project, initiative, and search contracts from the shared schemas", () => {
    const document = curveOpenApiDocument();
    expect(document.paths).toHaveProperty("/api/v1/projects");
    expect(document.paths).toHaveProperty("/api/v1/initiatives");
    expect(document.paths).toHaveProperty("/api/v1/search");
    expect(document.components.schemas).toEqual(expect.objectContaining({
      ProjectListQuery: expect.any(Object),
      InitiativeListQuery: expect.any(Object),
      WorkspaceSearchQuery: expect.any(Object),
      ProjectCreateInput: expect.any(Object),
      ProjectPatchInput: expect.any(Object),
      InitiativeCreateInput: expect.any(Object),
      InitiativePatchInput: expect.any(Object),
      ProjectUpdateInput: expect.any(Object),
      ProjectRollup: expect.any(Object),
      InitiativeRollup: expect.any(Object),
      ProjectUpdateSourceSnapshot: expect.any(Object),
      ProjectUpdateStaleness: expect.any(Object),
      ProjectUpdateRecord: expect.any(Object),
      ProjectOperatingDetail: expect.any(Object),
      InitiativeOperatingDetail: expect.any(Object),
    }));
    expect(document.paths["/api/v1/projects/{id}/updates"].post.requestBody.content["application/json"].schema).toEqual({ $ref: "#/components/schemas/ProjectUpdateInput" });
  });

  it("rejects browser-authored update snapshots at the shared contract boundary", () => {
    const valid = { health: "on_track", changeSummary: "Canonical evidence", confidence: 80 };
    expect(projectUpdateSchema.parse(valid)).toEqual({ ...valid, decisionsNeeded: [], ownerIds: [] });
    expect(() => projectUpdateSchema.parse({ ...valid, sourceSnapshot: { progress: 100 } })).toThrow();
    const schema = curveOpenApiDocument().components.schemas.ProjectUpdateInput as { properties?: Record<string, unknown>; additionalProperties?: boolean };
    expect(schema.properties).not.toHaveProperty("sourceSnapshot");
    expect(schema.additionalProperties).toBe(false);
  });
});
