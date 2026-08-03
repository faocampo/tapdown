import { describe, expect, it } from "vitest";
import type { Issue, WorkflowState } from "@/modules/work/domain/types";
import { dashboardQuickFilterUrl, hasQuickFilter, issueMatchesQuickFilter, readQuickFilterParams } from "./quick-filter";

const states: WorkflowState[] = [
  { id: "s-started", name: "In progress", category: "started", color: "#6366f1", position: 0 },
  { id: "s-done", name: "Done", category: "completed", color: "#22c55e", position: 1 },
];

const me = { id: "u-me", name: "Me", email: "me@curve.test", initials: "ME", color: "#000" };
const other = { id: "u-other", name: "Other", email: "other@curve.test", initials: "OT", color: "#111" };

function buildIssue(overrides: Partial<Issue> = {}): Issue {
  return {
    id: "i-1",
    identifier: "CURVE-1",
    title: "Sample",
    description: "",
    teamId: "t-1",
    stateId: "s-started",
    priority: "medium",
    assignees: [me],
    labels: [],
    updatedAt: "2026-01-01T00:00:00.000Z",
    createdAt: "2026-01-01T00:00:00.000Z",
    comments: [],
    activities: [],
    ...overrides,
  };
}

const now = new Date("2026-07-23T00:00:00.000Z");

describe("dashboard quick-filter URL", () => {
  it("builds issue list URLs that IssuesView can actually filter", () => {
    expect(dashboardQuickFilterUrl("curve", "assignee")).toBe("/w/curve/issues?assignee=me");
    expect(dashboardQuickFilterUrl("curve", "blocked")).toBe("/w/curve/issues?blocked=1");
    expect(dashboardQuickFilterUrl("curve", "overdue")).toBe("/w/curve/issues?overdue=1");
  });
});

describe("readQuickFilterParams", () => {
  it("parses the params emitted by the dashboard metric cards", () => {
    expect(readQuickFilterParams(new URLSearchParams("assignee=me"))).toEqual({ assignee: "me", blocked: false, overdue: false });
    expect(readQuickFilterParams(new URLSearchParams("blocked=1"))).toEqual({ assignee: undefined, blocked: true, overdue: false });
    expect(readQuickFilterParams(new URLSearchParams("overdue=1"))).toEqual({ assignee: undefined, blocked: false, overdue: true });
    expect(hasQuickFilter(readQuickFilterParams(new URLSearchParams("")))).toBe(false);
  });
});

describe("issueMatchesQuickFilter", () => {
  it("filters to issues assigned to the current user when assignee=me", () => {
    const mine = buildIssue({ id: "i-mine", assignees: [me] });
    const theirs = buildIssue({ id: "i-theirs", assignees: [other] });
    const params = readQuickFilterParams(new URLSearchParams("assignee=me"));
    expect(issueMatchesQuickFilter(mine, states, params, me.id, now)).toBe(true);
    expect(issueMatchesQuickFilter(theirs, states, params, me.id, now)).toBe(false);
  });

  it("filters to issues with a blocking reason when blocked=1", () => {
    const blocked = buildIssue({ id: "i-blocked", blockedReason: "Waiting on vendor" });
    const unblocked = buildIssue({ id: "i-open" });
    const params = readQuickFilterParams(new URLSearchParams("blocked=1"));
    expect(issueMatchesQuickFilter(blocked, states, params, me.id, now)).toBe(true);
    expect(issueMatchesQuickFilter(unblocked, states, params, me.id, now)).toBe(false);
  });

  it("filters to incomplete issues past their due date when overdue=1", () => {
    const overdue = buildIssue({ id: "i-overdue", dueDate: "2026-07-01" });
    const upcoming = buildIssue({ id: "i-upcoming", dueDate: "2026-08-01" });
    const completedLate = buildIssue({ id: "i-late-done", dueDate: "2026-07-01", stateId: "s-done" });
    const params = readQuickFilterParams(new URLSearchParams("overdue=1"));
    expect(issueMatchesQuickFilter(overdue, states, params, me.id, now)).toBe(true);
    expect(issueMatchesQuickFilter(upcoming, states, params, me.id, now)).toBe(false);
    expect(issueMatchesQuickFilter(completedLate, states, params, me.id, now)).toBe(false);
  });

  it("uses the workspace calendar date for overdue filtering", () => {
    const params = readQuickFilterParams(new URLSearchParams("overdue=1"));
    const midnightUtc = new Date("2026-07-23T03:30:00.000Z");
    const dueTodayInLosAngeles = buildIssue({ id: "i-la-today", dueDate: "2026-07-22" });
    const overdueInLosAngeles = buildIssue({ id: "i-la-overdue", dueDate: "2026-07-21" });

    expect(issueMatchesQuickFilter(dueTodayInLosAngeles, states, params, me.id, midnightUtc, "America/Los_Angeles")).toBe(false);
    expect(issueMatchesQuickFilter(overdueInLosAngeles, states, params, me.id, midnightUtc, "America/Los_Angeles")).toBe(true);
  });

  it("returns true for every issue when no quick filter is active", () => {
    const params = readQuickFilterParams(new URLSearchParams(""));
    expect(issueMatchesQuickFilter(buildIssue(), states, params, me.id, now)).toBe(true);
  });
});
