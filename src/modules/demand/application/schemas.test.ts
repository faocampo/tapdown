import { describe, expect, it } from "vitest";
import { bulkDemandTriageSchema, demandTriageSchema } from "./schemas";

describe("demand triage schemas", () => {
  it("requires canonical demand for duplicates", () => {
    expect(demandTriageSchema.safeParse({ decision: "duplicate", reason: "Same request" }).success).toBe(false);
    expect(demandTriageSchema.safeParse({ decision: "duplicate", reason: "Same request", canonicalId: "11111111-1111-4111-8111-111111111111" }).success).toBe(true);
  });

  it("requires future snooze timestamps for single and bulk triage", () => {
    const future = new Date(Date.now() + 86_400_000).toISOString();
    expect(demandTriageSchema.safeParse({ decision: "snoozed", reason: "Wait", snoozeUntil: future }).success).toBe(true);
    expect(bulkDemandTriageSchema.safeParse({ demandIds: ["11111111-1111-4111-8111-111111111111"], decision: "snoozed", reason: "Wait" }).success).toBe(false);
  });
});
