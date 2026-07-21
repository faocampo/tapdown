import { describe, expect, it } from "vitest";
import { assertTransition, calculateProgress, extractIssueIdentifiers, stableImportKey } from "./rules";
import type { Issue, Workflow } from "./types";

const workflow: Workflow = {
  id: "development",
  name: "Product Development",
  states: [
    { id: "backlog", name: "Backlog", category: "backlog", color: "#94a3b8", position: 0 },
    { id: "development", name: "Development", category: "started", color: "#6366f1", position: 1 },
    { id: "done", name: "Done", category: "completed", color: "#22c55e", position: 2 },
  ],
  transitions: [
    { from: "backlog", to: "development" },
    { from: "development", to: "done" },
    { from: "done", to: "development" },
  ],
};

describe("workflow invariants", () => {
  it("allows configured transitions", () => expect(() => assertTransition(workflow, "development", "done", "member")).not.toThrow());
  it("blocks skipping workflow states", () => expect(() => assertTransition(workflow, "backlog", "done", "member")).toThrow(/allowed next state/i));
  it("requires manager access to reopen completed work", () => expect(() => assertTransition(workflow, "done", "development", "member")).toThrow(/manager/i));
});

describe("progress", () => {
  it("rounds completion across eligible issues", () => {
    const issues = [{ stateId: "done" }, { stateId: "development" }, { stateId: "done" }] as Issue[];
    expect(calculateProgress(issues, new Set(["done"]))).toBe(67);
  });
});

describe("integration and migration helpers", () => {
  it("extracts unique issue keys", () => expect(extractIssueIdentifiers("WEB-123 fix; refs web-123 and API-9")).toEqual(["WEB-123", "API-9"]));
  it("normalizes external source identity", () => expect(stableImportKey(" ClickUp ", "task-18")).toBe("clickup:task-18"));
});
