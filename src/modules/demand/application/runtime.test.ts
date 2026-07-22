import { describe, expect, it } from "vitest";
import { bulkDemandTriageSchema, demandCreateSchema, demandTriageSchema } from "./schemas";

describe("demand inbox contracts", () => {
  it("requires source provenance fields when a source is supplied", () => {
    expect(() => demandCreateSchema.parse({ title: "Customer request", source: { provider: "slack" } })).toThrow();
  });
  it("requires a reason for every triage decision", () => {
    expect(() => demandTriageSchema.parse({ decision: "accepted" })).toThrow();
    expect(demandTriageSchema.parse({ decision: "accepted", reason: "Fits current product objective." }).decision).toBe("accepted");
  });
  it("bounds bulk triage to governed decisions and a bounded batch", () => {
    expect(() => bulkDemandTriageSchema.parse({ demandIds: [], decision: "deferred", reason: "Capacity review" })).toThrow();
    expect(bulkDemandTriageSchema.parse({ demandIds: ["00000000-0000-4000-8000-000000000001"], decision: "deferred", reason: "Capacity review" }).decision).toBe("deferred");
  });
});
