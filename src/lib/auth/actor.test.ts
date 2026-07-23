import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getPrisma } from "@/lib/db";
import { setDbRequestContext } from "@/lib/db-context";
import { createSupabaseServerClient } from "./server";
import { resolveActor, resolveActorFromAuthenticatedUser } from "./actor";
import { enforceActorRequestQuotas } from "@/lib/request-quota";

vi.mock("@/lib/db", () => ({ getPrisma: vi.fn() }));
vi.mock("@/lib/db-context", () => ({ setDbRequestContext: vi.fn() }));
vi.mock("./server", () => ({ createSupabaseServerClient: vi.fn() }));
vi.mock("@/lib/request-quota", () => ({ enforceActorRequestQuotas: vi.fn(), enforceDemoActorRequestQuotas: vi.fn() }));
vi.mock("@/lib/env", () => ({ getWebRuntimeEnvironment: vi.fn(() => ({ CURVE_DEMO_MODE: false, KANBAN_PERSISTENCE_MODE: "postgres" })) }));

const getPrismaMock = vi.mocked(getPrisma);
const setContextMock = vi.mocked(setDbRequestContext);
const createClientMock = vi.mocked(createSupabaseServerClient);
const quotaMock = vi.mocked(enforceActorRequestQuotas);
const originalPersistenceMode = process.env.KANBAN_PERSISTENCE_MODE;

describe("authenticated actor resolution", () => {
  beforeEach(() => {
    process.env.KANBAN_PERSISTENCE_MODE = "postgres";
    getPrismaMock.mockReset();
    setContextMock.mockReset();
    createClientMock.mockReset();
    quotaMock.mockReset();
  });

  afterEach(() => {
    if (originalPersistenceMode === undefined) delete process.env.KANBAN_PERSISTENCE_MODE;
    else process.env.KANBAN_PERSISTENCE_MODE = originalPersistenceMode;
  });

  it("fails closed when workspace membership claims are absent", async () => {
    await expect(resolveActorFromAuthenticatedUser({ id: "user-1", app_metadata: {} }))
      .rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(getPrismaMock).not.toHaveBeenCalled();
  });

  it("returns a stable unauthenticated denial for an invalid session cookie", async () => {
    createClientMock.mockResolvedValue({
      auth: { getUser: vi.fn().mockResolvedValue({ data: { user: null }, error: new Error("Invalid session") }) },
    } as never);
    await expect(resolveActor()).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
    expect(getPrismaMock).not.toHaveBeenCalled();
  });

  it("derives active workspace and team roles from the database rather than trusting role claims", async () => {
    const membership = { findUnique: vi.fn().mockResolvedValue({ status: "active", role: "manager" }) };
    const teamMembership = {
      findMany: vi.fn().mockResolvedValue([
        { teamId: "team-managed", role: "manager" },
        { teamId: "team-member", role: "member" },
      ]),
    };
    getPrismaMock.mockReturnValue({ membership, teamMembership } as never);

    const actor = await resolveActorFromAuthenticatedUser({
      id: "user-1",
      app_metadata: {
        workspace_id: "workspace-1",
        workspace_role: "admin",
        team_ids: ["untrusted-team"],
      },
    });

    expect(setContextMock).toHaveBeenCalledWith({ userId: "user-1", workspaceId: "workspace-1" });
    expect(membership.findUnique).toHaveBeenCalledWith({
      where: { workspaceId_userId: { workspaceId: "workspace-1", userId: "user-1" } },
    });
    expect(actor).toEqual({
      userId: "user-1",
      workspaceId: "workspace-1",
      role: "manager",
      teamIds: ["team-managed", "team-member"],
      teamRoles: { "team-managed": "manager", "team-member": "member" },
    });
    expect(quotaMock).toHaveBeenCalledWith(expect.anything(), actor, { user: undefined, workspace: undefined });
  });

  it("rejects suspended or cross-workspace-inactive membership before resource access", async () => {
    getPrismaMock.mockReturnValue({
      membership: { findUnique: vi.fn().mockResolvedValue({ status: "suspended", role: "admin" }) },
      teamMembership: { findMany: vi.fn() },
    } as never);

    await expect(resolveActorFromAuthenticatedUser({
      id: "user-1",
      app_metadata: { workspace_id: "workspace-2", workspace_role: "admin" },
    })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});
