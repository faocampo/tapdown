import { describe, expect, it } from "vitest";
import { formatDate } from "./utils";

describe("formatDate", () => {
  it("renders unavailable or invalid source dates without throwing", () => {
    expect(formatDate("")).toBe("—");
    expect(formatDate(null)).toBe("—");
    expect(formatDate("not-a-date")).toBe("—");
  });

  it("formats a valid persisted date", () => {
    expect(formatDate(new Date(2026, 6, 23))).not.toBe("—");
  });
});
