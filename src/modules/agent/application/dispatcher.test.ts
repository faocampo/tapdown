import { describe, expect, it } from "vitest";
import { dispatchAgentRun, requiredApprovalClasses } from "./dispatcher";
describe("agent dispatcher", () => {
  it("does not execute providers outside persistent mode", async () => { const original = process.env.KANBAN_PERSISTENCE_MODE; delete process.env.KANBAN_PERSISTENCE_MODE; await expect(dispatchAgentRun("run-1")).resolves.toMatchObject({ status: "skipped" }); if (original) process.env.KANBAN_PERSISTENCE_MODE = original; });
  it("normalizes policy approval classes to governed keys", () => { expect(requiredApprovalClasses(["merge", "deployment", "merge", "unknown"])).toEqual(["merge", "deployment"]); });
});
