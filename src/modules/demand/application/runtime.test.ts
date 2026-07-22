import { describe, expect, it } from "vitest";
import { demandCreateSchema, demandTriageSchema } from "./schemas";

describe("demand inbox contracts", () => {
  it("requires source provenance fields when a source is supplied", () => {
    expect(() => demandCreateSchema.parse({ title: "Customer request", source: { provider: "slack" } })).toThrow();
  });
  it("requires a reason for every triage decision", () => {
    expect(() => demandTriageSchema.parse({ decision: "accepted" })).toThrow();
    expect(demandTriageSchema.parse({ decision: "accepted", reason: "Fits current product objective." }).decision).toBe("accepted");
  });
});
