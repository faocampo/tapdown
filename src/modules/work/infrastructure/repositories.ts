import { Prisma, PrismaClient } from "@/generated/prisma/client";

export const issueInclude = {
  team: { select: { id: true, key: true, name: true, workflowId: true } },
  project: { select: { id: true, name: true, initiativeId: true } },
  state: { select: { id: true, name: true, category: true, color: true, position: true } },
  assignees: { include: { user: true } },
  labels: { include: { label: true } },
  comments: { where: { deletedAt: null }, orderBy: { createdAt: "asc" as const }, include: { author: true } },
  activities: { orderBy: { createdAt: "asc" as const } },
  links: true,
} satisfies Prisma.IssueInclude;

export type IssueRow = Prisma.IssueGetPayload<{ include: typeof issueInclude }>;

export const projectSummarySelect = {
  id: true,
  version: true,
  teamId: true,
  initiativeId: true,
  name: true,
  description: true,
  state: true,
  health: true,
  startDate: true,
  targetDate: true,
  progressMode: true,
  manualProgress: true,
  computedProgress: true,
  updatedAt: true,
} satisfies Prisma.ProjectSelect;

export const initiativeSummarySelect = {
  id: true,
  version: true,
  name: true,
  description: true,
  state: true,
  startDate: true,
  targetDate: true,
  progressMode: true,
  manualProgress: true,
  computedProgress: true,
  updatedAt: true,
} satisfies Prisma.InitiativeSelect;

export type ProjectSummaryRow = Prisma.ProjectGetPayload<{ select: typeof projectSummarySelect }>;
export type InitiativeSummaryRow = Prisma.InitiativeGetPayload<{ select: typeof initiativeSummarySelect }> & {
  projects: Array<{ id: string }>;
};

export type IssueListQuery = {
  where: Prisma.IssueWhereInput;
  orderBy?: Prisma.IssueOrderByWithRelationInput[];
  take: number;
  cursor?: string;
};

export type ProjectListQuery = {
  where: Prisma.ProjectWhereInput;
  take: number;
  cursor?: WorkListCursor;
};

export type InitiativeListQuery = {
  where: Prisma.InitiativeWhereInput;
  projectWhere: Prisma.ProjectWhereInput;
  take: number;
  cursor?: WorkListCursor;
};

export type WorkListCursor = {
  updatedAt: Date;
  resourceId: string;
};

export type SearchCursor = {
  rank: number;
  updatedAt: Date;
  type: "issue" | "project" | "initiative";
  resourceId: string;
};

export type SearchRow = SearchCursor & {
  id: string;
  title: string;
  highlight: string;
};

export function createWorkRepository(prisma: PrismaClient) {
  return {
    listIssues({ where, orderBy, take, cursor }: IssueListQuery) {
      return prisma.issue.findMany({
        where,
        include: issueInclude,
        orderBy: orderBy ?? [{ updatedAt: "desc" }, { id: "desc" }],
        take: take + 1,
        ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
      });
    },

    findIssue(where: Prisma.IssueWhereInput) {
      return prisma.issue.findFirst({ where, include: issueInclude });
    },

    listProjects({ where, take, cursor }: ProjectListQuery) {
      return prisma.project.findMany({
        where: cursor
          ? {
              AND: [
                where,
                {
                  OR: [
                    { updatedAt: { lt: cursor.updatedAt } },
                    { updatedAt: cursor.updatedAt, id: { lt: cursor.resourceId } },
                  ],
                },
              ],
            }
          : where,
        select: projectSummarySelect,
        orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
        take: take + 1,
      });
    },

    findProject(where: Prisma.ProjectWhereInput, issueWhere: Prisma.IssueWhereInput) {
      return prisma.project.findFirst({
        where,
        select: {
          ...projectSummarySelect,
          createdAt: true,
          issues: { where: issueWhere, include: issueInclude, orderBy: [{ updatedAt: "desc" }, { id: "desc" }] },
          team: { select: { id: true, name: true, key: true } },
          workflow: { select: { id: true, name: true } },
          initiative: { select: { id: true, name: true } },
        },
      });
    },

    listInitiatives({ where, projectWhere, take, cursor }: InitiativeListQuery) {
      return prisma.initiative.findMany({
        where: cursor
          ? {
              AND: [
                where,
                {
                  OR: [
                    { updatedAt: { lt: cursor.updatedAt } },
                    { updatedAt: cursor.updatedAt, id: { lt: cursor.resourceId } },
                  ],
                },
              ],
            }
          : where,
        select: {
          ...initiativeSummarySelect,
          projects: { where: projectWhere, select: { id: true } },
        },
        orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
        take: take + 1,
      });
    },

    findInitiative(where: Prisma.InitiativeWhereInput, projectWhere: Prisma.ProjectWhereInput, issueWhere: Prisma.IssueWhereInput) {
      return prisma.initiative.findFirst({
        where,
        select: {
          ...initiativeSummarySelect,
          createdAt: true,
          projects: {
            where: projectWhere,
            select: {
              ...projectSummarySelect,
              createdAt: true,
              issues: { where: issueWhere, include: issueInclude, orderBy: [{ updatedAt: "desc" }, { id: "desc" }] },
              team: { select: { id: true, name: true, key: true } },
            },
            orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
          },
        },
      });
    },

    searchWorkspace(input: { workspaceId: string; teamIds: string[]; isAdmin: boolean; query: string; take: number; cursor?: SearchCursor }) {
      const escapedQuery = input.query.replace(/[\\%_]/g, "\\$&");
      const contains = `%${escapedQuery}%`;
      const prefix = `${escapedQuery}%`;
      const teamScope = input.isAdmin
        ? Prisma.empty
        : input.teamIds.length
          ? Prisma.sql`AND team_id IN (${Prisma.join(input.teamIds.map((id) => Prisma.sql`${id}::uuid`))})`
          : Prisma.sql`AND false`;
      const initiativeScope = input.isAdmin
        ? Prisma.empty
        : input.teamIds.length
          ? Prisma.sql`AND EXISTS (
              SELECT 1
              FROM public.projects visible_projects
              WHERE visible_projects.initiative_id = initiatives.id
                AND visible_projects.workspace_id = ${input.workspaceId}::uuid
                AND visible_projects.archived_at IS NULL
                AND visible_projects.team_id IN (${Prisma.join(input.teamIds.map((id) => Prisma.sql`${id}::uuid`))})
            )`
          : Prisma.sql`AND false`;
      const after = input.cursor
        ? Prisma.sql`WHERE (
            rank > ${input.cursor.rank}
            OR (rank = ${input.cursor.rank} AND updated_at < ${input.cursor.updatedAt})
            OR (rank = ${input.cursor.rank} AND updated_at = ${input.cursor.updatedAt} AND type > ${input.cursor.type})
            OR (rank = ${input.cursor.rank} AND updated_at = ${input.cursor.updatedAt} AND type = ${input.cursor.type} AND resource_id > ${input.cursor.resourceId})
          )`
        : Prisma.empty;
      return prisma.$queryRaw<SearchRow[]>(Prisma.sql`
        WITH search_results AS (
          SELECT
            'issue'::text AS type,
            issues.id::text AS resource_id,
            issues.identifier AS id,
            issues.title,
            issues.title AS highlight,
            issues.updated_at,
            CASE
              WHEN lower(issues.identifier) = lower(${input.query}) OR lower(issues.title) = lower(${input.query}) THEN 0
              WHEN issues.identifier ILIKE ${prefix} ESCAPE '\\' OR issues.title ILIKE ${prefix} ESCAPE '\\' THEN 1
              ELSE 2
            END AS rank
          FROM public.issues
          WHERE issues.workspace_id = ${input.workspaceId}::uuid
            AND issues.archived_at IS NULL
            ${teamScope}
            AND (
              issues.identifier ILIKE ${contains} ESCAPE '\\'
              OR issues.title ILIKE ${contains} ESCAPE '\\'
              OR issues.search_text ILIKE ${contains} ESCAPE '\\'
            )

          UNION ALL

          SELECT
            'project'::text,
            projects.id::text,
            projects.id::text,
            projects.name,
            projects.name,
            projects.updated_at,
            CASE WHEN lower(projects.name) = lower(${input.query}) THEN 0 WHEN projects.name ILIKE ${prefix} ESCAPE '\\' THEN 1 ELSE 2 END
          FROM public.projects
          WHERE projects.workspace_id = ${input.workspaceId}::uuid
            AND projects.archived_at IS NULL
            ${teamScope}
            AND (
              projects.name ILIKE ${contains} ESCAPE '\\'
              OR projects.description::text ILIKE ${contains} ESCAPE '\\'
            )

          UNION ALL

          SELECT
            'initiative'::text,
            initiatives.id::text,
            initiatives.id::text,
            initiatives.name,
            initiatives.name,
            initiatives.updated_at,
            CASE WHEN lower(initiatives.name) = lower(${input.query}) THEN 0 WHEN initiatives.name ILIKE ${prefix} ESCAPE '\\' THEN 1 ELSE 2 END
          FROM public.initiatives
          WHERE initiatives.workspace_id = ${input.workspaceId}::uuid
            AND initiatives.archived_at IS NULL
            ${initiativeScope}
            AND (
              initiatives.name ILIKE ${contains} ESCAPE '\\'
              OR initiatives.description::text ILIKE ${contains} ESCAPE '\\'
            )
        )
        SELECT
          type,
          resource_id AS "resourceId",
          id,
          title,
          highlight,
          updated_at AS "updatedAt",
          rank
        FROM search_results
        ${after}
        ORDER BY rank ASC, updated_at DESC, type ASC, resource_id ASC
        LIMIT ${input.take + 1}
      `);
    },
  };
}
