import { describe, expect, it } from "vitest";
import { normalizeVisibleIssueFields, sortIssues } from "./issue-display";

const issues = [
  { id: "3", identifier: "WEB-3", title: "Gamma", priority: "low" as const, createdAt: "2026-07-03T00:00:00Z", updatedAt: "2026-07-04T00:00:00Z", dueDate: null },
  { id: "1", identifier: "WEB-1", title: "Alpha", priority: "urgent" as const, createdAt: "2026-07-01T00:00:00Z", updatedAt: "2026-07-03T00:00:00Z", dueDate: "2026-07-10" },
  { id: "2", identifier: "WEB-2", title: "Beta", priority: "urgent" as const, createdAt: "2026-07-02T00:00:00Z", updatedAt: "2026-07-03T00:00:00Z", dueDate: "2026-07-08" },
];

describe("sortIssues", () => {
  it("normalizes supported visible fields in a stable order", () => {
    expect(normalizeVisibleIssueFields(["dueDate", "unknown", "status", "status"])).toEqual(["status", "dueDate"]);
  });
  it("orders supported fields without mutating the source array", () => {
    expect(sortIssues(issues, [{ field: "priority", direction: "asc" }]).map((issue) => issue.identifier)).toEqual(["WEB-1", "WEB-2", "WEB-3"]);
    expect(sortIssues(issues, [{ field: "updatedAt", direction: "desc" }]).map((issue) => issue.identifier)).toEqual(["WEB-3", "WEB-1", "WEB-2"]);
    expect(issues.map((issue) => issue.identifier)).toEqual(["WEB-3", "WEB-1", "WEB-2"]);
  });

  it("places empty due dates after dated work and resolves ties deterministically", () => {
    expect(sortIssues(issues, [{ field: "dueDate", direction: "asc" }]).map((issue) => issue.identifier)).toEqual(["WEB-2", "WEB-1", "WEB-3"]);
    expect(sortIssues(issues, [{ field: "updatedAt", direction: "asc" }]).map((issue) => issue.identifier)).toEqual(["WEB-1", "WEB-2", "WEB-3"]);
  });
});
