import { describe, expect, it } from "vitest";
import {
  calendarDateInTimeZone,
  dateOnlyToDate,
  formatDate,
  formatDateOnly,
  isDateOnlyBefore,
  parseDateOnly,
  toDateOnly,
} from "./utils";

describe("formatDate", () => {
  it("renders unavailable or invalid source dates without throwing", () => {
    expect(formatDate("")).toBe("—");
    expect(formatDate(null)).toBe("—");
    expect(formatDate("not-a-date")).toBe("—");
  });

  it("formats a valid persisted date", () => {
    expect(formatDate(new Date(2026, 6, 23))).not.toBe("—");
  });

  it("keeps date-only values on the same calendar day in western and eastern timezones", () => {
    expect(formatDate("2026-08-15", { timeZone: "UTC" })).toBe("Aug 15");
    expect(formatDate("2026-08-15", { timeZone: "America/Los_Angeles" })).toBe("Aug 15");
    expect(formatDate("2026-08-15", { timeZone: "Asia/Tokyo" })).toBe("Aug 15");
    expect(formatDateOnly("2026-08-15", { includeYear: true })).toBe("Aug 15, 2026");
  });

  it("still formats date-time values as localized instants", () => {
    expect(formatDate("2026-08-15T00:00:00.000Z", { timeZone: "America/Los_Angeles" })).toBe("Aug 14");
    expect(formatDate("2026-08-15T00:00:00.000Z", { timeZone: "Asia/Tokyo" })).toBe("Aug 15");
  });

  it("parses, stores, and compares date-only values without browser-local midnight assumptions", () => {
    expect(parseDateOnly("2026-02-29")).toBeNull();
    expect(parseDateOnly("2028-02-29")).toEqual({ year: 2028, month: 2, day: 29 });
    expect(toDateOnly("2026-08-15T23:00:00.000Z")).toBe("2026-08-15");
    expect(dateOnlyToDate("2026-08-15")?.toISOString()).toBe("2026-08-15T00:00:00.000Z");

    const now = new Date("2026-08-15T03:30:00.000Z");
    expect(calendarDateInTimeZone(now, "UTC")).toBe("2026-08-15");
    expect(calendarDateInTimeZone(now, "America/Los_Angeles")).toBe("2026-08-14");
    expect(calendarDateInTimeZone(now, "Asia/Tokyo")).toBe("2026-08-15");
    expect(isDateOnlyBefore("2026-08-14", now, "America/Los_Angeles")).toBe(false);
    expect(isDateOnlyBefore("2026-08-13", now, "America/Los_Angeles")).toBe(true);
  });
});
