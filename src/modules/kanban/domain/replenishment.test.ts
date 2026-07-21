import { describe, expect, it } from "vitest";
import { flowIssue } from "./fixtures";
import { rankReplenishment } from "./replenishment";

describe("replenishment", () => {
  it("orders expedite, fixed-date, standard, then intangible work", () => {
    const candidates = ["standard", "intangible", "expedite", "fixed_date"].map((classOfService, index) => ({ ...flowIssue({ id: String(index), classOfService: classOfService as "standard" }), replenishmentRank: index, dependencyReady: true }));
    expect(rankReplenishment(candidates).map((item) => item.classOfService)).toEqual(["expedite", "fixed_date", "standard", "intangible"]);
  });
});
