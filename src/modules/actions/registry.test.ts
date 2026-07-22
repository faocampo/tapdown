import { describe, expect, it } from "vitest";
import { executeAction, listActions } from "./registry";
describe("action registry", () => {
  it("exposes shared work actions", async () => { const actions = await listActions(); expect(actions.map((action) => action.id)).toEqual(expect.arrayContaining(["issue.update", "issue.comment", "issue.transition", "demand.triage"])); });
  it("uses the same action executor for an issue update", async () => { const result = await executeAction("issue.update", { identifier: "issue-1", expectedVersion: 1, patch: { title: "Updated through registry" } }, { actor: { userId: "u1", workspaceId: "workspace-curve", role: "admin", teamIds: ["team-web"] }, resource: { workspaceId: "workspace-curve", teamId: "team-web", id: "issue-1" }, requestId: "action-test" }); expect(result).toMatchObject({ title: "Updated through registry" }); });
});
