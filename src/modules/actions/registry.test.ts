import { beforeEach, describe, expect, it } from "vitest";
import { executeAction, listActions, type ActionContext } from "./registry";
import { claimActionUndo, completeActionUndo, resetActionUndoForTests } from "./undo";
import type { TransitionActor } from "@/modules/kanban/domain/types";

const actor: TransitionActor = { userId: "u1", workspaceId: "workspace-curve", role: "admin", teamIds: ["team-web"] };

beforeEach(() => { process.env.KANBAN_PERSISTENCE_MODE = "demo"; resetActionUndoForTests(); });
describe("action registry", () => {
  it("exposes shared work actions with command metadata", async () => { const actions = await listActions(); expect(actions.map((action) => action.id)).toEqual(expect.arrayContaining(["issue.create", "issue.update", "issue.comment", "issue.transition", "initiative.update", "view.create", "demand.triage", "kanban.pull-next", "review.create", "policy.activate"])); expect(actions.find((action) => action.id === "issue.create")).toMatchObject({ label: "Create issue", category: "issue", shortcut: "C" }); });
  it("returns a truthful disabled reason when a resource is required", async () => { const actions = await listActions({ actor: { userId: "u1", workspaceId: "workspace-curve", role: "member", teamIds: ["team-web"] }, resource: { workspaceId: "workspace-curve" }, requestId: "action-list" }); expect(actions.find((action) => action.id === "issue.update")).toMatchObject({ available: false, disabledReason: "Select a workspace resource first.", optimisticPolicy: "rollback", auditEventType: "issue.updated" }); });
  it("does not treat team scope as an issue resource", async () => { const actions = await listActions({ actor: { userId: "u1", workspaceId: "workspace-curve", role: "member", teamIds: ["team-web"] }, resource: { workspaceId: "workspace-curve", teamId: "team-web" }, requestId: "action-list" }); expect(actions.find((action) => action.id === "issue.comment")).toMatchObject({ available: false, disabledReason: "Select a workspace resource first." }); });
  it("uses the same action executor for an issue update", async () => { const result = await executeAction("issue.update", { identifier: "issue-1", expectedVersion: 1, patch: { title: "Updated through registry" } }, { actor, resource: { workspaceId: actor.workspaceId, teamId: "team-web", id: "issue-1" }, requestId: "action-test" }); expect(result).toMatchObject({ title: "Updated through registry" }); });
  it("creates a single-use compensation command for reversible updates", async () => {
    const context: ActionContext = { actor, resource: { workspaceId: actor.workspaceId, teamId: "team-web", id: "issue-1" }, requestId: "undoable-update" };
    await executeAction("issue.update", { identifier: "issue-1", expectedVersion: 1, patch: { title: "Undoable title" } }, context);
    expect(context.undoId).toMatch(/^[0-9a-f-]{36}$/);
    const undo = await claimActionUndo(context.undoId!, actor);
    expect(undo).toMatchObject({ compensationAction: "issue.update", status: "processing" });
    const restored = await executeAction(undo.compensationAction, undo.compensationInput, { actor, resource: { workspaceId: actor.workspaceId, teamId: "team-web", id: "issue-1" }, requestId: "undo-update", suppressUndo: true });
    await completeActionUndo(undo.id, actor);
    expect(restored).toMatchObject({ title: "Updated through registry" });
    await expect(claimActionUndo(undo.id, actor)).rejects.toMatchObject({ code: "CONFLICT" });
  });
});
