import { describe, expect, it } from "vitest";
import { validateReportNarrative } from "./narrative";
describe("report citation validation", () => {
  it("rejects unsupported metrics and citations", () => { const result = validateReportNarrative({ throughput: 4 }, { sections: [{ heading: "Flow", body: "", citations: ["missing"], metrics: { throughput: 5 } }], sources: [] }); expect(result.valid).toBe(false); expect(result.errors).toHaveLength(2); });
  it("accepts frozen values with a source", () => { expect(validateReportNarrative({ throughput: 4 }, { sections: [{ heading: "Flow", body: "Four items delivered.", citations: ["metrics"], metrics: { throughput: 4 } }], sources: [{ sourceType: "metric", sourceId: "metrics", label: "Flow metrics" }] }).valid).toBe(true); });
});
