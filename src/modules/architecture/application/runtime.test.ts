import { describe, expect, it } from "vitest";
import { createArchitectureSnapshot, listIssueArchitectureLinks } from "./runtime";
import { diffArchitectureSnapshots } from "../domain/diff";

describe("architecture snapshots", () => {
  it("rejects relationships without grounded components", async () => {
    await expect(createArchitectureSnapshot({ userId: "u", workspaceId: "w", role: "manager", teamIds: [] }, { revision: "abc", components: [{ key: "web", name: "Web", kind: "container", evidence: [] }], relationships: [{ sourceKey: "web", targetKey: "missing", type: "calls", evidence: [], confidence: 100 }] }, "r")).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
  });
  it("produces a deterministic dataset hash in demo mode", async () => {
    const input = { revision: "abc", components: [{ key: "web", name: "Web", kind: "container" as const, evidence: [] }], relationships: [] };
    const a = await createArchitectureSnapshot({ userId: "u", workspaceId: "w", role: "manager", teamIds: [] }, input, "r");
    const b = await createArchitectureSnapshot({ userId: "u", workspaceId: "w", role: "manager", teamIds: [] }, input, "r");
    expect(a.datasetHash).toBe(b.datasetHash);
  });
  it("keeps issue architecture links tenant-scoped when persistence is disabled", async () => {
    await expect(listIssueArchitectureLinks({ userId: "u", workspaceId: "w", role: "member", teamIds: [] }, "issue-1")).resolves.toEqual([]);
  });
  it("returns deterministic component and relationship changes", () => {
    const result = diffArchitectureSnapshots({ id: "a", revision: "one", components: [{ key: "web", name: "Web", kind: "container" }, { key: "db", name: "DB", kind: "database" }], relationships: [{ sourceKey: "web", targetKey: "db", type: "reads" }] }, { id: "b", revision: "two", components: [{ key: "web", name: "Web API", kind: "container" }, { key: "queue", name: "Queue", kind: "external" }], relationships: [{ sourceKey: "web", targetKey: "queue", type: "publishes" }] });
    expect(result.summary).toEqual({ componentsAdded: 1, componentsRemoved: 1, componentsChanged: 1, relationshipsAdded: 1, relationshipsRemoved: 1 });
    expect(result.components.changed[0]?.key).toBe("web");
  });
});
