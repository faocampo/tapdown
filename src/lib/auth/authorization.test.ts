import { describe, expect, it } from "vitest";
import type { TransitionActor } from "@/modules/kanban/domain/types";
import { assertAuthorized, assertManager, assertTeamAccess, effectiveTeamRole } from "./authorization";

const actor: TransitionActor = {
  userId: "user-1",
  workspaceId: "workspace-1",
  role: "manager",
  teamIds: ["team-1", "team-2"],
  teamRoles: { "team-1": "manager", "team-2": "member" },
};

describe("authorization boundary", () => {
  it("preserves the effective role for each assigned team", () => {
    expect(effectiveTeamRole(actor, "team-1")).toBe("manager");
    expect(effectiveTeamRole(actor, "team-2")).toBe("member");
    expect(effectiveTeamRole(actor, "team-3")).toBeNull();
  });

  it("allows a manager only on the manager-assigned team", () => {
    expect(() => assertManager(actor, "workspace-1", "team-1")).not.toThrow();
    expect(() => assertManager(actor, "workspace-1", "team-2")).toThrowError("permission");
  });

  it("rejects cross-workspace and unassigned-team access", () => {
    expect(() => assertTeamAccess(actor, "workspace-2", "team-1")).toThrowError("permission");
    expect(() => assertAuthorized(actor, "issue.read", { workspaceId: "workspace-1", teamId: "team-3" })).toThrowError("permission");
    expect(() => assertAuthorized(actor, "issue.write", { workspaceId: "workspace-2", teamId: "team-2" })).toThrowError("permission");
  });

  it("allows an administrator across teams", () => {
    const administrator: TransitionActor = { ...actor, role: "admin", teamIds: [] };
    expect(() => assertTeamAccess(administrator, "workspace-1", "team-99")).not.toThrow();
    expect(() => assertManager(administrator, "workspace-1", "team-99")).not.toThrow();
  });

  it("does not promote a workspace manager on a member-assigned team", () => {
    expect(() => assertAuthorized(actor, "review.manage", { workspaceId: "workspace-1", teamId: "team-1" })).not.toThrow();
    expect(() => assertAuthorized(actor, "review.manage", { workspaceId: "workspace-1", teamId: "team-2" })).toThrowError("permission");
  });
});
