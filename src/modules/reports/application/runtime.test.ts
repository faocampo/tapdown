import { describe, expect, it } from "vitest";
import { createReportSnapshot } from "./runtime";

describe("report snapshots", () => {
  it("freezes the dataset identity before narrative generation", async () => {
    const result = await createReportSnapshot({ userId: "u", workspaceId: "w", role: "manager", teamIds: [] }, { audience: "engineering_leadership", datasetVersion: "metrics-v1", sourceData: { throughput: 5 } }, "r");
    expect(result.status).toBe("draft");
    expect("sourceHash" in result).toBe(true);
  });
});
