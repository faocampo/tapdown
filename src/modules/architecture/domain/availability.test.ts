import { describe, expect, it } from "vitest";
import { calculateAvailability } from "./availability";
describe("availability modeling", () => {
  it("models independent redundancy deterministically", () => {
    const result = calculateAvailability([{ key: "db", availabilityPercent: 99, redundancy: 2 }]);
    expect(result.availabilityPercent).toBeCloseTo(99.99, 5);
  });
  it("does not multiply common-cause replicas as independent", () => {
    const result = calculateAvailability([{ key: "a", availabilityPercent: 99, redundancy: 2, commonCauseGroup: "region" }, { key: "b", availabilityPercent: 98, redundancy: 2, commonCauseGroup: "region" }]);
    expect(result.availabilityPercent).toBeCloseTo(99.96, 5);
  });
});
