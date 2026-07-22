import { describe, expect, it } from "vitest";
import { createArchitectureSnapshot } from "./runtime";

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
});
