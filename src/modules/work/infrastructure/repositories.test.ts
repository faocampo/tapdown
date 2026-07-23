import { describe, expect, it, vi } from "vitest";
import { createWorkRepository } from "./repositories";

function client() {
  return {
    issue: { findMany: vi.fn(), findFirst: vi.fn() },
    project: { findMany: vi.fn().mockResolvedValue([]), findFirst: vi.fn() },
    initiative: { findMany: vi.fn().mockResolvedValue([]), findFirst: vi.fn() },
    $queryRaw: vi.fn().mockResolvedValue([]),
  };
}

describe("work repository contracts", () => {
  it("uses stable bounded cursors for projects and initiatives", async () => {
    const prisma = client();
    const repository = createWorkRepository(prisma as never);

    const cursor = { updatedAt: new Date("2026-07-23T12:00:00.000Z"), resourceId: "project-a" };
    await repository.listProjects({ where: { workspaceId: "workspace-a" }, take: 25, cursor });
    expect(prisma.project.findMany).toHaveBeenCalledWith(expect.objectContaining({
      take: 26,
      orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
      where: {
        AND: [
          { workspaceId: "workspace-a" },
          {
            OR: [
              { updatedAt: { lt: cursor.updatedAt } },
              { updatedAt: cursor.updatedAt, id: { lt: "project-a" } },
            ],
          },
        ],
      },
    }));

    await repository.listInitiatives({
      where: { workspaceId: "workspace-a" },
      projectWhere: { teamId: { in: ["team-a"] } },
      take: 10,
      cursor: { ...cursor, resourceId: "initiative-a" },
    });
    expect(prisma.initiative.findMany).toHaveBeenCalledWith(expect.objectContaining({
      take: 11,
      orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
      where: {
        AND: [
          { workspaceId: "workspace-a" },
          {
            OR: [
              { updatedAt: { lt: cursor.updatedAt } },
              { updatedAt: cursor.updatedAt, id: { lt: "initiative-a" } },
            ],
          },
        ],
      },
    }));
    expect(prisma.initiative.findMany.mock.calls[0]?.[0]).toMatchObject({
      select: { projects: { where: { teamId: { in: ["team-a"] } }, select: { id: true } } },
    });
  });

  it("selects only explicit canonical fields for project and initiative details", async () => {
    const prisma = client();
    const repository = createWorkRepository(prisma as never);

    await repository.findProject({ workspaceId: "workspace-a", id: "project-a" }, { workspaceId: "workspace-a" });
    const projectQuery = prisma.project.findFirst.mock.calls[0]?.[0];
    expect(projectQuery).toHaveProperty("select");
    expect(projectQuery).not.toHaveProperty("include");
    expect(projectQuery.select).toEqual(expect.objectContaining({
      id: true,
      version: true,
      createdAt: true,
      updatedAt: true,
      issues: expect.any(Object),
    }));

    await repository.findInitiative(
      { workspaceId: "workspace-a", id: "initiative-a" },
      { workspaceId: "workspace-a" },
      { workspaceId: "workspace-a" },
    );
    const initiativeQuery = prisma.initiative.findFirst.mock.calls[0]?.[0];
    expect(initiativeQuery).toHaveProperty("select");
    expect(initiativeQuery).not.toHaveProperty("include");
    expect(initiativeQuery.select).toEqual(expect.objectContaining({
      id: true,
      version: true,
      createdAt: true,
      updatedAt: true,
      projects: expect.objectContaining({
        select: expect.objectContaining({ id: true, version: true, createdAt: true, updatedAt: true }),
      }),
    }));
  });

  it("builds one parameterized, team-scoped, deterministically ordered workspace search", async () => {
    const prisma = client();
    const repository = createWorkRepository(prisma as never);
    await repository.searchWorkspace({
      workspaceId: "11111111-1111-4111-8111-111111111111",
      teamIds: ["22222222-2222-4222-8222-222222222222"],
      isAdmin: false,
      query: "platform",
      take: 20,
    });

    expect(prisma.$queryRaw).toHaveBeenCalledOnce();
    const sql = prisma.$queryRaw.mock.calls[0]?.[0] as { strings: readonly string[]; values: readonly unknown[] };
    const text = sql.strings.join("?");
    expect(text).toContain("public.issues");
    expect(text).toContain("public.projects");
    expect(text).toContain("public.initiatives");
    expect(text).toContain("visible_projects.team_id IN");
    expect(text).toContain("ORDER BY rank ASC, updated_at DESC, type ASC, resource_id ASC");
    expect(text).toContain("LIMIT");
    expect(text).not.toContain("platform");
    expect(sql.values).toContain("platform");
  });

  it("escapes SQL wildcard characters so search input remains literal", async () => {
    const prisma = client();
    const repository = createWorkRepository(prisma as never);
    await repository.searchWorkspace({
      workspaceId: "11111111-1111-4111-8111-111111111111",
      teamIds: [],
      isAdmin: true,
      query: "100%_ready",
      take: 20,
    });

    const sql = prisma.$queryRaw.mock.calls[0]?.[0] as { strings: readonly string[]; values: readonly unknown[] };
    expect(sql.strings.join("?")).toContain("ESCAPE '\\'");
    expect(sql.values).toContain("%100\\%\\_ready%");
    expect(sql.values).toContain("100\\%\\_ready%");
  });

  it("fails closed at query construction when a non-admin has no visible teams", async () => {
    const prisma = client();
    const repository = createWorkRepository(prisma as never);
    await repository.searchWorkspace({
      workspaceId: "11111111-1111-4111-8111-111111111111",
      teamIds: [],
      isAdmin: false,
      query: "platform",
      take: 20,
    });
    const sql = prisma.$queryRaw.mock.calls[0]?.[0] as { strings: readonly string[] };
    expect(sql.strings.join("?")).toContain("AND false");
  });
});
