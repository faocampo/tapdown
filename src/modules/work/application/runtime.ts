import { createHash } from "node:crypto";
import { Prisma } from "@/generated/prisma/client";
import { getPrisma } from "@/lib/db";
import { assertAuthorized, assertTeamAccess, effectiveTeamRole } from "@/lib/auth/authorization";
import type { TransitionActor } from "@/modules/kanban/domain/types";
import { consolidateDailyMetrics } from "@/modules/kanban/domain/metrics";
import type { Initiative, Issue, Person, Project } from "../domain/types";
import {
  buildInitiativeRollup,
  buildProjectRollup,
  buildProjectUpdateSourceSnapshot,
  evaluateProjectUpdateStaleness,
  type ProjectIssueEvidence,
  type ProjectRollup,
} from "../domain/rollups";
import type { InitiativeListQueryInput, IssueCreateInput, ProjectListQueryInput, ProjectUpdateInput, WorkspaceSearchQueryInput } from "./schemas";
import { compareFilterRecords, matchesFilter, type FilterAst } from "./filter";
import { compileInitiativeFilter, compileIssueFilter, compileIssueOrder, compileProjectFilter } from "./query-compiler";
import { findValidIdempotencyReplay, idempotencyRetentionUntil } from "@/lib/idempotency";
import {
  createWorkRepository,
  initiativeSummarySelect,
  issueInclude,
  projectSummarySelect,
  type InitiativeSummaryRow,
  type IssueRow,
  type ProjectSummaryRow,
  type SearchCursor,
  type SearchRow,
  type WorkListCursor,
} from "../infrastructure/repositories";

function isPostgresMode() {
  if (process.env.KANBAN_PERSISTENCE_MODE === "postgres") return true;
  if (process.env.KANBAN_PERSISTENCE_MODE === "demo" && process.env.NODE_ENV !== "production") return false;
  throw Object.assign(new Error("Work persistence mode is not explicitly configured."), { code: "CONFIGURATION_INVALID" });
}
const isUuid = (value: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
async function getDemoState() { return (await import("./demo-runtime")).demoState; }

function person(user: { id: string; displayName: string; email: string; avatarUrl: string | null }): Person {
  const name = user.displayName || user.email;
  const initials = name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toUpperCase()).join("") || "?";
  return { id: user.id, name, email: user.email, initials, color: "#64748b" };
}

function actorPerson(userId: string): Person {
  return { id: userId, name: userId, email: "", initials: "?", color: "#64748b" };
}

const unassignedPerson: Person = { id: "unassigned", name: "Unassigned", email: "", initials: "—", color: "#94a3b8" };

function textFromJson(value: Prisma.JsonValue | null | undefined) {
  if (typeof value === "string") return value;
  if (value && typeof value === "object" && !Array.isArray(value) && typeof value.text === "string") return value.text;
  return "";
}

function mapIssue(row: IssueRow): Issue {
  return {
    id: row.id,
    identifier: row.identifier,
    title: row.title,
    description: textFromJson(row.description),
    teamId: row.teamId,
    projectId: row.projectId ?? undefined,
    stateId: row.stateId,
    version: row.version,
    priority: row.priority,
    assignees: row.assignees.map((entry) => person(entry.user)),
    labels: row.labels.map((entry) => ({ id: entry.label.id, name: entry.label.name, color: entry.label.color })),
    estimate: row.estimate ?? undefined,
    dueDate: row.dueDate?.toISOString().slice(0, 10),
    updatedAt: row.updatedAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
    blockedReason: row.blockedFromStateId ? "This work is blocked." : undefined,
    comments: row.comments.map((comment) => ({ id: comment.id, author: person(comment.author), body: comment.plaintext, createdAt: comment.createdAt.toISOString(), editedAt: comment.editedAt?.toISOString() })),
    activities: row.activities.map((activity) => ({ id: activity.id, actor: actorPerson(activity.actorId), action: activity.eventType, detail: textFromJson(activity.newValue), createdAt: activity.createdAt.toISOString() })),
    gitlabLinks: row.links.map((link) => ({ type: link.type as "merge_request" | "branch" | "commit", title: link.title, status: "linked", url: link.url })),
  };
}

function mapComment(comment: { id: string; author: { id: string; displayName: string; email: string; avatarUrl: string | null }; plaintext: string; createdAt: Date; editedAt: Date | null }): { id: string; author: Person; body: string; createdAt: string; editedAt?: string } {
  return { id: comment.id, author: person(comment.author), body: comment.plaintext, createdAt: comment.createdAt.toISOString(), editedAt: comment.editedAt?.toISOString() };
}

type CanonicalProject = Project & { version: number; updatedAt: string };
type CanonicalInitiative = Initiative & { version: number; updatedAt: string };

function isoTimestamp(value: Date | string | undefined) {
  if (!value) return new Date(0).toISOString();
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function issueEvidence(
  issue: {
    id: string;
    stateId: string;
    version?: number;
    updatedAt?: Date | string;
    blockedFromStateId?: string | null;
    blockedReason?: string;
    state?: { category: string };
  },
  stateCategory?: string,
): ProjectIssueEvidence {
  return {
    id: issue.id,
    stateId: issue.stateId,
    stateCategory: issue.state?.category ?? stateCategory ?? "unstarted",
    blocked: Boolean(issue.blockedFromStateId || issue.blockedReason),
    version: issue.version ?? 1,
    updatedAt: isoTimestamp(issue.updatedAt),
  };
}

function withProjectRollup(project: CanonicalProject, rollup: ProjectRollup) {
  return { ...project, progress: rollup.progress, rollup };
}

function mapProject(row: ProjectSummaryRow): CanonicalProject {
  return {
    id: row.id,
    version: row.version,
    name: row.name,
    summary: textFromJson(row.description),
    teamId: row.teamId,
    initiativeId: row.initiativeId ?? undefined,
    state: row.state as Project["state"],
    health: row.health as Project["health"],
    owner: unassignedPerson,
    startDate: row.startDate?.toISOString().slice(0, 10) ?? "",
    targetDate: row.targetDate?.toISOString().slice(0, 10) ?? "",
    progressMode: row.progressMode,
    progress: row.progressMode === "manual" ? row.manualProgress ?? 0 : row.computedProgress,
    updatedAt: row.updatedAt.toISOString(),
  };
}

function mapInitiative(row: InitiativeSummaryRow): CanonicalInitiative {
  return {
    id: row.id,
    version: row.version,
    name: row.name,
    summary: textFromJson(row.description),
    state: row.state as Initiative["state"],
    owner: unassignedPerson,
    startDate: row.startDate?.toISOString().slice(0, 10) ?? "",
    targetDate: row.targetDate?.toISOString().slice(0, 10) ?? "",
    progressMode: row.progressMode,
    progress: row.progressMode === "manual" ? row.manualProgress ?? 0 : row.computedProgress,
    projectIds: row.projects.map((project) => project.id),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function encodeSearchCursor(cursor: SearchCursor) {
  return Buffer.from(JSON.stringify({
    rank: cursor.rank,
    updatedAt: cursor.updatedAt.toISOString(),
    type: cursor.type,
    resourceId: cursor.resourceId,
  })).toString("base64url");
}

function decodeSearchCursor(value: string | undefined): SearchCursor | undefined {
  if (!value) return undefined;
  try {
    const parsed = JSON.parse(Buffer.from(value, "base64url").toString("utf8")) as Partial<Record<keyof SearchCursor, unknown>>;
    const updatedAt = typeof parsed.updatedAt === "string" ? new Date(parsed.updatedAt) : null;
    if (
      !Number.isInteger(parsed.rank)
      || typeof parsed.rank !== "number"
      || parsed.rank < 0
      || !updatedAt
      || Number.isNaN(updatedAt.getTime())
      || !["issue", "project", "initiative"].includes(String(parsed.type))
      || typeof parsed.resourceId !== "string"
      || !parsed.resourceId
    ) throw new Error("invalid");
    return { rank: parsed.rank, updatedAt, type: parsed.type as SearchCursor["type"], resourceId: parsed.resourceId };
  } catch {
    throw Object.assign(new Error("The search cursor is invalid."), { code: "VALIDATION_FAILED" });
  }
}

function mapSearchResult(row: SearchRow) {
  return { type: row.type, id: row.id, title: row.title, highlight: row.highlight };
}

type WorkListKind = "project" | "initiative";

function encodeWorkListCursor(kind: WorkListKind, cursor: WorkListCursor) {
  return Buffer.from(JSON.stringify({
    kind,
    updatedAt: cursor.updatedAt.toISOString(),
    resourceId: cursor.resourceId,
  })).toString("base64url");
}

function decodeWorkListCursor(value: string | undefined, kind: WorkListKind): WorkListCursor | undefined {
  if (!value) return undefined;
  try {
    const parsed = JSON.parse(Buffer.from(value, "base64url").toString("utf8")) as {
      kind?: unknown;
      updatedAt?: unknown;
      resourceId?: unknown;
    };
    const updatedAt = typeof parsed.updatedAt === "string" ? new Date(parsed.updatedAt) : null;
    if (
      parsed.kind !== kind
      || !updatedAt
      || Number.isNaN(updatedAt.getTime())
      || typeof parsed.resourceId !== "string"
      || !parsed.resourceId
    ) throw new Error("invalid");
    return { updatedAt, resourceId: parsed.resourceId };
  } catch {
    throw Object.assign(new Error(`The ${kind} cursor is invalid.`), { code: "VALIDATION_FAILED" });
  }
}

function demoUpdatedAt(record: object) {
  const value = (record as DemoLifecycleRecord).updatedAt;
  const date = value ? new Date(value) : new Date(0);
  return Number.isNaN(date.getTime()) ? new Date(0) : date;
}

function isAfterWorkCursor(record: { id: string }, cursor: WorkListCursor) {
  const updatedAt = demoUpdatedAt(record);
  return updatedAt < cursor.updatedAt || (updatedAt.getTime() === cursor.updatedAt.getTime() && record.id < cursor.resourceId);
}

function visibleTeamWhere(actor: TransitionActor) {
  return actor.role === "admin" ? {} : { teamId: { in: actor.teamIds } };
}

function visibleInitiativeWhere(actor: TransitionActor): Prisma.InitiativeWhereInput {
  return {
    workspaceId: actor.workspaceId,
    archivedAt: null,
    ...(actor.role === "admin"
      ? {}
      : { projects: { some: { workspaceId: actor.workspaceId, archivedAt: null, teamId: { in: actor.teamIds } } } }),
  };
}

async function demoVisibleIssues(actor: TransitionActor) {
  const { issues } = await getDemoState();
  return issues.filter((issue) => actor.role === "admin" || actor.teamIds.includes(issue.teamId));
}

type DemoLifecycleRecord = { archivedAt?: string; version?: number; updatedAt?: string };
const isDemoActive = (record: object) => !(record as DemoLifecycleRecord).archivedAt;
const demoProjectUpdates: Array<{
  id: string;
  workspaceId: string;
  projectId: string;
  sourceSnapshot: ReturnType<typeof buildProjectUpdateSourceSnapshot>;
  health: string;
  changeSummary: string;
  confidence: number;
  decisionsNeeded: string[];
  ownerIds: string[];
  followUpAt?: string;
  createdBy: string;
  createdAt: string;
}> = [];

export interface IssueListResult { records: Issue[]; nextCursor: string | null }

export const workRuntime = {
  async bootstrap(actor: TransitionActor, requestedWorkspaceSlug?: string) {
    if (!isPostgresMode()) {
      const { people } = await getDemoState();
      const demoUser = people.find((person) => person.id === actor.userId) ?? people[0];
      const slug = "curve";
      if (requestedWorkspaceSlug && requestedWorkspaceSlug !== slug) throw Object.assign(new Error("The workspace route is not available to the authenticated actor."), { code: "NOT_FOUND" });
      return { workspace: { id: actor.workspaceId, slug, name: "Curve", timezone: "UTC" }, actor: { ...demoUser, role: actor.role }, capabilities: { canManagePolicies: actor.role !== "member", canStartAgentRuns: actor.role !== "member", canDeliverReports: actor.role !== "member" }, teams: await this.listTeams(actor), workflows: await this.listWorkflows(actor) };
    }
    const prisma = getPrisma(); const [workspace, user, teams, workflows] = await Promise.all([prisma.workspace.findFirst({ where: { id: actor.workspaceId, ...(requestedWorkspaceSlug ? { slug: requestedWorkspaceSlug } : {}) }, select: { id: true, slug: true, name: true, timezone: true } }), prisma.user.findUnique({ where: { id: actor.userId }, select: { id: true, email: true, displayName: true, avatarUrl: true } }), prisma.team.findMany({ where: { workspaceId: actor.workspaceId, isArchived: false, ...visibleTeamWhere(actor) }, select: { id: true, key: true, name: true, color: true, workflowId: true }, orderBy: { name: "asc" } }), prisma.workflow.findMany({ where: { workspaceId: actor.workspaceId, teams: actor.role === "admin" ? undefined : { some: { id: { in: actor.teamIds }, isArchived: false } } }, include: { states: { orderBy: { position: "asc" } }, teams: { where: { isArchived: false }, select: { id: true } } }, orderBy: { name: "asc" } })]); if (!workspace || !user) throw Object.assign(new Error("Workspace context was not found."), { code: "NOT_FOUND" }); const transitions = await prisma.workflowTransition.findMany({ where: { workflowId: { in: workflows.map((workflow) => workflow.id) } } }); return { workspace, actor: { ...person(user), role: actor.role }, capabilities: { canManagePolicies: actor.role !== "member", canStartAgentRuns: actor.role !== "member", canDeliverReports: actor.role !== "member" }, teams, workflows: workflows.map((workflow) => ({ ...workflow, transitions: transitions.filter((transition) => transition.workflowId === workflow.id).map((transition) => ({ from: transition.fromStateId, to: transition.toStateId })) })) };
  },

  async listProjects(actor: TransitionActor, input: ProjectListQueryInput & { filterAst?: FilterAst } = { pageSize: 50 }) {
    const filter = input.filterAst;
    const cursor = decodeWorkListCursor(input.after, "project");
    if (filter) compileProjectFilter(actor, filter);
    if (!isPostgresMode()) {
      const { projects, issues, workflow } = await getDemoState();
      const stateCategories = new Map(workflow.states.map((state) => [state.id, state.category]));
      const visible = projects
        .filter((project) => isDemoActive(project) && (actor.role === "admin" || actor.teamIds.includes(project.teamId)) && (!filter || matchesFilter(project as unknown as Record<string, unknown>, filter)))
        .sort((left, right) => demoUpdatedAt(right).getTime() - demoUpdatedAt(left).getTime() || right.id.localeCompare(left.id));
      const page = (cursor ? visible.filter((project) => isAfterWorkCursor(project, cursor)) : visible).slice(0, input.pageSize + 1);
      const records = page.slice(0, input.pageSize).map((project) => withProjectRollup(
        { ...project, version: (project as Project & DemoLifecycleRecord).version ?? 1, updatedAt: demoUpdatedAt(project).toISOString() },
        buildProjectRollup({
          projectId: project.id,
          progressMode: project.progressMode,
          manualProgress: project.progress,
          issues: issues.filter((issue) => issue.projectId === project.id).map((issue) => issueEvidence(issue, stateCategories.get(issue.stateId))),
        }),
      ));
      const last = records.at(-1);
      return {
        records,
        nextCursor: page.length > input.pageSize && last
          ? encodeWorkListCursor("project", { updatedAt: demoUpdatedAt(last), resourceId: last.id })
          : null,
      };
    }
    const prisma = getPrisma();
    const repository = createWorkRepository(prisma);
    const rows = await repository.listProjects({
      where: filter ? compileProjectFilter(actor, filter) : { workspaceId: actor.workspaceId, archivedAt: null, ...visibleTeamWhere(actor) },
      take: input.pageSize,
      cursor,
    });
    const pageRows = rows.slice(0, input.pageSize);
    const issueRows = pageRows.length ? await prisma.issue.findMany({
      where: { workspaceId: actor.workspaceId, archivedAt: null, projectId: { in: pageRows.map(({ id }) => id) }, ...visibleTeamWhere(actor) },
      select: { id: true, projectId: true, stateId: true, version: true, updatedAt: true, blockedFromStateId: true, state: { select: { category: true } } },
    }) : [];
    const records = pageRows.map((row) => withProjectRollup(
      mapProject(row),
      buildProjectRollup({
        projectId: row.id,
        progressMode: row.progressMode,
        manualProgress: row.manualProgress,
        issues: issueRows.filter((issue) => issue.projectId === row.id).map((issue) => issueEvidence(issue)),
      }),
    ));
    const last = rows.at(Math.min(input.pageSize, rows.length) - 1);
    return {
      records,
      nextCursor: rows.length > input.pageSize && last
        ? encodeWorkListCursor("project", { updatedAt: last.updatedAt, resourceId: last.id })
        : null,
    };
  },

  async listInitiatives(actor: TransitionActor, input: InitiativeListQueryInput & { filterAst?: FilterAst } = { pageSize: 50 }) {
    const filter = input.filterAst;
    const cursor = decodeWorkListCursor(input.after, "initiative");
    if (filter) compileInitiativeFilter(actor, filter);
    if (!isPostgresMode()) {
      const { initiatives, projects, issues, workflow } = await getDemoState();
      const visibleProjects = projects.filter((project) => isDemoActive(project) && (actor.role === "admin" || actor.teamIds.includes(project.teamId)));
      const visibleProjectIds = new Set(visibleProjects.map((project) => project.id));
      const stateCategories = new Map(workflow.states.map((state) => [state.id, state.category]));
      const visible = initiatives
        .filter((initiative) => isDemoActive(initiative) && (actor.role === "admin" || initiative.projectIds.some((id) => visibleProjectIds.has(id))) && (!filter || matchesFilter(initiative as unknown as Record<string, unknown>, filter)))
        .sort((left, right) => demoUpdatedAt(right).getTime() - demoUpdatedAt(left).getTime() || right.id.localeCompare(left.id));
      const page = (cursor ? visible.filter((initiative) => isAfterWorkCursor(initiative, cursor)) : visible).slice(0, input.pageSize + 1);
      const records = page.slice(0, input.pageSize).map((initiative) => {
        const projectEvidence = visibleProjects.filter((project) => project.initiativeId === initiative.id).map((project) => ({
          id: project.id,
          version: (project as Project & DemoLifecycleRecord).version ?? 1,
          updatedAt: demoUpdatedAt(project).toISOString(),
          state: project.state,
          health: project.health,
          rollup: buildProjectRollup({
            projectId: project.id,
            progressMode: project.progressMode,
            manualProgress: project.progress,
            issues: issues.filter((issue) => issue.projectId === project.id).map((issue) => issueEvidence(issue, stateCategories.get(issue.stateId))),
          }),
        }));
        const rollup = buildInitiativeRollup({
          initiativeId: initiative.id,
          progressMode: initiative.progressMode,
          manualProgress: initiative.progress,
          projects: projectEvidence,
        });
        return { ...initiative, version: (initiative as Initiative & DemoLifecycleRecord).version ?? 1, updatedAt: demoUpdatedAt(initiative).toISOString(), progress: rollup.progress, rollup };
      });
      const last = records.at(-1);
      return {
        records,
        nextCursor: page.length > input.pageSize && last
          ? encodeWorkListCursor("initiative", { updatedAt: demoUpdatedAt(last), resourceId: last.id })
          : null,
      };
    }
    const prisma = getPrisma();
    const repository = createWorkRepository(prisma);
    const projectWhere: Prisma.ProjectWhereInput = { workspaceId: actor.workspaceId, archivedAt: null, ...visibleTeamWhere(actor) };
    const rows = await repository.listInitiatives({
      where: filter ? compileInitiativeFilter(actor, filter) : visibleInitiativeWhere(actor),
      projectWhere,
      take: input.pageSize,
      cursor,
    });
    const pageRows = rows.slice(0, input.pageSize);
    const projectRows = pageRows.length ? await prisma.project.findMany({
      where: { workspaceId: actor.workspaceId, archivedAt: null, initiativeId: { in: pageRows.map(({ id }) => id) }, ...visibleTeamWhere(actor) },
      select: {
        ...projectSummarySelect,
        issues: {
          where: { workspaceId: actor.workspaceId, archivedAt: null, ...visibleTeamWhere(actor) },
          select: { id: true, stateId: true, version: true, updatedAt: true, blockedFromStateId: true, state: { select: { category: true } } },
        },
      },
    }) : [];
    const records = pageRows.map((row) => {
      const projects = projectRows.filter((project) => project.initiativeId === row.id).map((project) => ({
        id: project.id,
        version: project.version,
        updatedAt: project.updatedAt.toISOString(),
        state: project.state,
        health: project.health,
        rollup: buildProjectRollup({
          projectId: project.id,
          progressMode: project.progressMode,
          manualProgress: project.manualProgress,
          issues: project.issues.map((issue) => issueEvidence(issue)),
        }),
      }));
      const rollup = buildInitiativeRollup({
        initiativeId: row.id,
        progressMode: row.progressMode,
        manualProgress: row.manualProgress,
        projects,
      });
      return { ...mapInitiative(row), progress: rollup.progress, rollup };
    });
    const last = rows.at(Math.min(input.pageSize, rows.length) - 1);
    return {
      records,
      nextCursor: rows.length > input.pageSize && last
        ? encodeWorkListCursor("initiative", { updatedAt: last.updatedAt, resourceId: last.id })
        : null,
    };
  },

  async listTeams(actor: TransitionActor) {
    if (!isPostgresMode()) { const { teams } = await getDemoState(); return teams.filter((team) => actor.role === "admin" || actor.teamIds.includes(team.id)); }
    const teams = await getPrisma().team.findMany({ where: { workspaceId: actor.workspaceId, isArchived: false, ...visibleTeamWhere(actor) }, orderBy: { name: "asc" }, select: { id: true, key: true, name: true, color: true, workflowId: true } });
    return teams.filter((team): team is typeof team & { workflowId: string } => Boolean(team.workflowId));
  },

  async listWorkflows(actor: TransitionActor) {
    if (!isPostgresMode()) { const { workflow } = await getDemoState(); return [{ ...workflow, transitions: workflow.transitions }]; }
    const prisma = getPrisma();
    const workflows = await prisma.workflow.findMany({ where: { workspaceId: actor.workspaceId, teams: actor.role === "admin" ? undefined : { some: { id: { in: actor.teamIds }, isArchived: false } } }, include: { states: { orderBy: { position: "asc" } }, teams: { where: { isArchived: false }, select: { id: true } } }, orderBy: { name: "asc" } });
    const transitions = await prisma.workflowTransition.findMany({ where: { workflowId: { in: workflows.map((workflow) => workflow.id) } } });
    return workflows.map((workflow) => ({ id: workflow.id, name: workflow.name, description: workflow.description ?? "", states: workflow.states, transitions: transitions.filter((transition) => transition.workflowId === workflow.id).map((transition) => ({ from: transition.fromStateId, to: transition.toStateId })), teamIds: workflow.teams.map((team) => team.id) }));
  },

  async listIssues(actor: TransitionActor, input: { query?: string; size: number; cursor?: string; filter?: FilterAst }): Promise<IssueListResult> {
    if (!isPostgresMode()) {
      const visible = await demoVisibleIssues(actor);
      if (input.filter) compileIssueFilter(actor, input.filter);
      const query = input.query?.toLowerCase();
      const filtered = (query ? visible.filter((issue) => `${issue.identifier} ${issue.title} ${issue.description}`.toLowerCase().includes(query)) : visible)
        .filter((issue) => !input.filter || matchesFilter(issue as unknown as Record<string, unknown>, input.filter))
        .sort((left, right) => input.filter
          ? compareFilterRecords(left as unknown as Record<string, unknown>, right as unknown as Record<string, unknown>, input.filter)
          : 0);
      const start = input.cursor ? Math.max(0, filtered.findIndex((issue) => issue.id === input.cursor) + 1) : 0;
      const page = filtered.slice(start, start + input.size);
      return { records: page, nextCursor: filtered.length > start + input.size ? page.at(-1)?.id ?? null : null };
    }
    const prisma = getPrisma();
    const repository = createWorkRepository(prisma);
    const where: Prisma.IssueWhereInput = input.filter ? compileIssueFilter(actor, input.filter) : { workspaceId: actor.workspaceId, archivedAt: null, ...visibleTeamWhere(actor) };
    if (input.query) where.OR = [{ identifier: { contains: input.query, mode: "insensitive" } }, { title: { contains: input.query, mode: "insensitive" } }, { searchText: { contains: input.query, mode: "insensitive" } }];
    const rows = await repository.listIssues({ where, orderBy: input.filter ? compileIssueOrder(input.filter) : undefined, take: input.size, cursor: input.cursor });
    const page = rows.slice(0, input.size).map(mapIssue);
    return { records: page, nextCursor: rows.length > input.size ? page.at(-1)?.id ?? null : null };
  },

  async findIssue(actor: TransitionActor, identifier: string) {
    if (!isPostgresMode()) return (await demoVisibleIssues(actor)).find((issue) => issue.id === identifier || issue.identifier === identifier) ?? null;
    const repository = createWorkRepository(getPrisma());
    const row = await repository.findIssue({ workspaceId: actor.workspaceId, archivedAt: null, ...visibleTeamWhere(actor), OR: [{ identifier }, ...(isUuid(identifier) ? [{ id: identifier }] : [])] });
    return row ? mapIssue(row) : null;
  },

  async createIssue(actor: TransitionActor, input: IssueCreateInput, idempotencyKey: string, requestId: string) {
    assertAuthorized(actor, "issue.write", { workspaceId: actor.workspaceId, teamId: input.teamId });
    if (input.workspaceId !== actor.workspaceId) throw new Error("Workspace scope does not match the authenticated actor.");
    if (!isPostgresMode()) {
      const { teams, issues, workflow } = await getDemoState();
      const team = teams.find((candidate) => candidate.id === input.teamId);
      if (!team) throw Object.assign(new Error("The team was not found."), { code: "NOT_FOUND" });
      const number = Math.max(0, ...issues.filter((issue) => issue.teamId === team.id).map((issue) => Number(issue.identifier.split("-").at(-1)) || 0)) + 1;
      const issue: Issue = { id: crypto.randomUUID(), identifier: `${team.key}-${number}`, title: input.title, description: input.description, teamId: team.id, projectId: input.projectId, stateId: input.stateId ?? workflow.states.find((state) => state.category === "backlog")?.id ?? workflow.states[0].id, priority: input.priority, version: 1, assignees: [], labels: [], dueDate: input.dueDate, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), comments: [], activities: [] };
      issues.unshift(issue);
      return issue;
    }
    if (!isUuid(input.workspaceId) || !isUuid(input.teamId) || (input.projectId && !isUuid(input.projectId)) || (input.stateId && !isUuid(input.stateId)) || input.assigneeIds.some((id) => !isUuid(id)) || input.labelIds.some((id) => !isUuid(id))) {
      throw Object.assign(new Error("Persistent issue identifiers must be UUIDs."), { code: "VALIDATION_FAILED" });
    }
    const prisma = getPrisma();
    const payloadHash = createHash("sha256").update(JSON.stringify(input)).digest("hex");
    return prisma.$transaction(async (tx) => {
      const existing = await findValidIdempotencyReplay(tx, { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: idempotencyKey });
      if (existing) {
        if (existing.payloadHash !== payloadHash) throw Object.assign(new Error("The idempotency key was already used with a different request."), { code: "CONFLICT" });
        return JSON.parse(JSON.stringify(existing.response)) as Issue;
      }
      const team = await tx.team.findFirst({ where: { id: input.teamId, workspaceId: actor.workspaceId, isArchived: false }, select: { id: true, key: true, workflowId: true } });
      if (!team) throw Object.assign(new Error("The team was not found."), { code: "NOT_FOUND" });
      if (!team.workflowId) throw Object.assign(new Error("The team has no workflow configured."), { code: "KANBAN_POLICY_INVALID" });
      const defaultState = input.stateId ? null : await tx.workflowState.findFirst({ where: { workflowId: team.workflowId, category: { in: ["unstarted", "backlog"] } }, orderBy: { position: "asc" }, select: { id: true } });
      const stateId = input.stateId ?? defaultState?.id;
      if (!stateId) throw Object.assign(new Error("The team has no initial workflow state."), { code: "KANBAN_POLICY_INVALID" });
      const state = await tx.workflowState.findFirst({ where: { id: stateId, workflowId: team.workflowId }, select: { id: true } });
      if (!state) throw Object.assign(new Error("The workflow state is not available to this team."), { code: "FORBIDDEN" });
      if (input.projectId) {
        const project = await tx.project.findFirst({ where: { id: input.projectId, workspaceId: actor.workspaceId, teamId: input.teamId, archivedAt: null } });
        if (!project) throw Object.assign(new Error("The project is not available in this team."), { code: "FORBIDDEN" });
      }
      if (input.assigneeIds.length) {
        const assigneeCount = await tx.user.count({ where: { id: { in: input.assigneeIds }, memberships: { some: { workspaceId: actor.workspaceId, status: "active" } } } });
        if (assigneeCount !== new Set(input.assigneeIds).size) throw Object.assign(new Error("Every assignee must be an active workspace member."), { code: "FORBIDDEN" });
      }
      if (input.labelIds.length) {
        const labelCount = await tx.label.count({ where: { id: { in: input.labelIds }, workspaceId: actor.workspaceId } });
        if (labelCount !== new Set(input.labelIds).size) throw Object.assign(new Error("Every label must belong to the workspace."), { code: "FORBIDDEN" });
      }
      const nextNumberRows = await tx.$queryRaw<Array<{ next_number: number }>>(Prisma.sql`select public.allocate_issue_number(${input.teamId}::uuid) as next_number`);
      const number = Number(nextNumberRows[0]?.next_number);
      if (!Number.isInteger(number) || number < 1) throw Object.assign(new Error("The team issue number could not be allocated."), { code: "INTERNAL_ERROR" });
      const issueId = crypto.randomUUID();
      const row = await tx.issue.create({ data: { id: issueId, workspaceId: actor.workspaceId, teamId: input.teamId, projectId: input.projectId, stateId, creatorId: actor.userId, number, identifier: `${team.key}-${number}`, title: input.title, description: { text: input.description }, searchText: `${input.title} ${input.description}`, priority: input.priority, dueDate: input.dueDate ? new Date(input.dueDate) : undefined, currentStateEnteredAt: new Date(), assignees: { create: input.assigneeIds.map((userId) => ({ userId })) }, labels: { create: input.labelIds.map((labelId) => ({ labelId })) } }, include: issueInclude });
      const response = mapIssue(row);
      await tx.activity.create({ data: { workspaceId: actor.workspaceId, issueId, actorId: actor.userId, eventType: "issue.created", newValue: { identifier: response.identifier }, requestId } });
      await tx.outboxEvent.create({ data: { workspaceId: actor.workspaceId, eventType: "issue.created", aggregateType: "issue", aggregateId: issueId, payload: { issueId, identifier: response.identifier }, deduplicationKey: `issue-created:${idempotencyKey}` } });
      await tx.idempotencyKey.create({ data: { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: idempotencyKey, payloadHash, response: JSON.parse(JSON.stringify(response)) as Prisma.InputJsonValue, expiresAt: idempotencyRetentionUntil() } });
      return response;
    });
  },

  async updateIssue(actor: TransitionActor, identifier: string, patch: { title?: string; description?: string; priority?: "urgent" | "high" | "medium" | "low" | "none"; dueDate?: string | null }, expectedVersion: number, requestId: string) {
    if (!isPostgresMode()) {
      const issue = (await demoVisibleIssues(actor)).find((candidate) => candidate.id === identifier || candidate.identifier === identifier);
      if (!issue) throw Object.assign(new Error("The issue was not found."), { code: "NOT_FOUND" });
      if (patch.title !== undefined) issue.title = patch.title;
      if (patch.description !== undefined) issue.description = patch.description;
      if (patch.priority !== undefined) issue.priority = patch.priority;
      if (patch.dueDate !== undefined) issue.dueDate = patch.dueDate ?? undefined;
      issue.version = (issue.version ?? 1) + 1;
      issue.updatedAt = new Date().toISOString();
      return issue;
    }
    const prisma = getPrisma();
    const payloadHash = createHash("sha256").update(JSON.stringify({ identifier, patch, expectedVersion })).digest("hex");
    return prisma.$transaction(async (tx) => {
      const replay = await findValidIdempotencyReplay(tx, { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: requestId });
      if (replay) {
        if (replay.payloadHash !== payloadHash) throw Object.assign(new Error("The idempotency key was already used with a different request."), { code: "CONFLICT" });
        return JSON.parse(JSON.stringify(replay.response)) as Issue;
      }
      const where: Prisma.IssueWhereInput = { workspaceId: actor.workspaceId, archivedAt: null, ...visibleTeamWhere(actor), OR: [{ identifier }, ...(isUuid(identifier) ? [{ id: identifier }] : [])] };
      const current = await tx.issue.findFirst({ where, include: { team: { select: { id: true } } } });
      if (!current) throw Object.assign(new Error("The issue was not found."), { code: "NOT_FOUND" });
      assertTeamAccess(actor, actor.workspaceId, current.teamId, "issue.write");
      if (current.version !== expectedVersion) throw Object.assign(new Error("The issue changed after this request was prepared."), { code: "FLOW_VERSION_CONFLICT", details: { expectedVersion, currentVersion: current.version } });
      const data: Prisma.IssueUpdateInput = { version: { increment: 1 } };
      if (patch.title !== undefined) data.title = patch.title;
      if (patch.description !== undefined) { data.description = { text: patch.description }; data.searchText = `${patch.title ?? current.title} ${patch.description}`; }
      if (patch.priority !== undefined) data.priority = patch.priority;
      if (patch.dueDate !== undefined) data.dueDate = patch.dueDate ? new Date(patch.dueDate) : null;
      const updated = await tx.issue.update({ where: { id: current.id }, data, include: issueInclude });
      await tx.activity.create({ data: { workspaceId: actor.workspaceId, issueId: current.id, actorId: actor.userId, eventType: "issue.updated", oldValue: { version: current.version }, newValue: { fields: Object.keys(patch) }, requestId } });
      await tx.outboxEvent.create({ data: { workspaceId: actor.workspaceId, eventType: "issue.updated", aggregateType: "issue", aggregateId: current.id, payload: { issueId: current.id, fields: Object.keys(patch) }, deduplicationKey: `issue-updated:${requestId}` } });
      const response = mapIssue(updated);
      await tx.idempotencyKey.create({ data: { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: requestId, payloadHash, response: JSON.parse(JSON.stringify(response)) as Prisma.InputJsonValue, expiresAt: idempotencyRetentionUntil() } });
      return response;
    });
  },

  async addComment(actor: TransitionActor, identifier: string, body: string, requestId: string) {
    if (!isPostgresMode()) {
      const issue = (await demoVisibleIssues(actor)).find((candidate) => candidate.id === identifier || candidate.identifier === identifier);
      if (!issue) throw Object.assign(new Error("The issue was not found."), { code: "NOT_FOUND" });
      const comment = { id: crypto.randomUUID(), author: { id: actor.userId, name: "Demo administrator", email: "", initials: "DA", color: "#64748b" }, body, createdAt: new Date().toISOString() };
      issue.comments.push(comment);
      return comment;
    }
    const prisma = getPrisma();
    const payloadHash = createHash("sha256").update(JSON.stringify({ identifier, body })).digest("hex");
    return prisma.$transaction(async (tx) => {
      const replay = await findValidIdempotencyReplay(tx, { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: requestId });
      if (replay) {
        if (replay.payloadHash !== payloadHash) throw Object.assign(new Error("The idempotency key was already used with a different request."), { code: "CONFLICT" });
        return JSON.parse(JSON.stringify(replay.response));
      }
      const where: Prisma.IssueWhereInput = { workspaceId: actor.workspaceId, archivedAt: null, ...visibleTeamWhere(actor), OR: [{ identifier }, ...(isUuid(identifier) ? [{ id: identifier }] : [])] };
      const issue = await tx.issue.findFirst({ where, select: { id: true, teamId: true } });
      if (!issue) throw Object.assign(new Error("The issue was not found."), { code: "NOT_FOUND" });
      assertTeamAccess(actor, actor.workspaceId, issue.teamId, "issue.write");
      const comment = await tx.comment.create({ data: { workspaceId: actor.workspaceId, issueId: issue.id, authorId: actor.userId, body: { text: body }, plaintext: body } });
      await tx.activity.create({ data: { workspaceId: actor.workspaceId, issueId: issue.id, actorId: actor.userId, eventType: "comment.created", newValue: { commentId: comment.id }, requestId } });
      await tx.outboxEvent.create({ data: { workspaceId: actor.workspaceId, eventType: "comment.created", aggregateType: "issue", aggregateId: issue.id, payload: { issueId: issue.id, commentId: comment.id }, deduplicationKey: `comment-created:${comment.id}` } });
      await tx.idempotencyKey.create({ data: { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: requestId, payloadHash, response: JSON.parse(JSON.stringify(comment)) as Prisma.InputJsonValue, expiresAt: idempotencyRetentionUntil() } });
      return comment;
    });
  },

  async editComment(actor: TransitionActor, issueIdentifier: string, commentId: string, body: string, requestId: string) {
    const trimmed = body.trim();
    if (!trimmed) throw Object.assign(new Error("Comment body cannot be empty."), { code: "VALIDATION_FAILED" });
    if (!isPostgresMode()) {
      const issue = (await demoVisibleIssues(actor)).find((candidate) => candidate.id === issueIdentifier || candidate.identifier === issueIdentifier);
      if (!issue) throw Object.assign(new Error("The issue was not found."), { code: "NOT_FOUND" });
      const comment = issue.comments.find((candidate) => candidate.id === commentId);
      if (!comment) throw Object.assign(new Error("The comment was not found."), { code: "NOT_FOUND" });
      if (comment.author.id !== actor.userId) throw Object.assign(new Error("You can only edit your own comments."), { code: "FORBIDDEN" });
      comment.body = trimmed;
      comment.editedAt = new Date().toISOString();
      return comment;
    }
    const prisma = getPrisma();
    const payloadHash = createHash("sha256").update(JSON.stringify({ issueIdentifier, commentId, body })).digest("hex");
    return prisma.$transaction(async (tx) => {
      const replay = await findValidIdempotencyReplay(tx, { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: requestId });
      if (replay) {
        if (replay.payloadHash !== payloadHash) throw Object.assign(new Error("The idempotency key was already used with a different request."), { code: "CONFLICT" });
        return JSON.parse(JSON.stringify(replay.response));
      }
      const where: Prisma.IssueWhereInput = { workspaceId: actor.workspaceId, archivedAt: null, ...visibleTeamWhere(actor), OR: [{ identifier: issueIdentifier }, ...(isUuid(issueIdentifier) ? [{ id: issueIdentifier }] : [])] };
      const issue = await tx.issue.findFirst({ where, select: { id: true, teamId: true } });
      if (!issue) throw Object.assign(new Error("The issue was not found."), { code: "NOT_FOUND" });
      assertTeamAccess(actor, actor.workspaceId, issue.teamId, "issue.write");
      const existing = await tx.comment.findFirst({ where: { id: commentId, workspaceId: actor.workspaceId, issueId: issue.id }, select: { id: true, authorId: true } });
      if (!existing) throw Object.assign(new Error("The comment was not found."), { code: "NOT_FOUND" });
      if (existing.authorId !== actor.userId) throw Object.assign(new Error("You can only edit your own comments."), { code: "FORBIDDEN" });
      const comment = await tx.comment.update({ where: { id: commentId }, data: { body: { text: trimmed }, plaintext: trimmed, editedAt: new Date() }, include: { author: true } });
      await tx.activity.create({ data: { workspaceId: actor.workspaceId, issueId: issue.id, actorId: actor.userId, eventType: "comment.updated", oldValue: { commentId }, newValue: { commentId }, requestId } });
      await tx.outboxEvent.create({ data: { workspaceId: actor.workspaceId, eventType: "comment.updated", aggregateType: "issue", aggregateId: issue.id, payload: { issueId: issue.id, commentId: comment.id }, deduplicationKey: `comment-updated:${comment.id}` } });
      await tx.idempotencyKey.create({ data: { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: requestId, payloadHash, response: JSON.parse(JSON.stringify(comment)) as Prisma.InputJsonValue, expiresAt: idempotencyRetentionUntil() } });
      return mapComment(comment);
    });
  },

  async search(actor: TransitionActor, input: WorkspaceSearchQueryInput) {
    const cursor = decodeSearchCursor(input.after);
    if (!isPostgresMode()) {
      const normalized = input.query.toLowerCase();
      const { projects, initiatives } = await getDemoState();
      const visibleProjects = projects.filter((project) => isDemoActive(project) && (actor.role === "admin" || actor.teamIds.includes(project.teamId)));
      const visibleProjectIds = new Set(visibleProjects.map((project) => project.id));
      const rank = (value: string) => value.toLowerCase() === normalized ? 0 : value.toLowerCase().startsWith(normalized) ? 1 : 2;
      const rows = [
        ...(await demoVisibleIssues(actor))
          .filter((issue) => `${issue.identifier} ${issue.title} ${issue.description}`.toLowerCase().includes(normalized))
          .map((issue) => ({ type: "issue" as const, resourceId: issue.id, id: issue.identifier, title: issue.title, highlight: issue.title, updatedAt: new Date(issue.updatedAt), rank: Math.min(rank(issue.identifier), rank(issue.title)) })),
        ...visibleProjects
          .filter((project) => `${project.name} ${project.summary}`.toLowerCase().includes(normalized))
          .map((project) => ({ type: "project" as const, resourceId: project.id, id: project.id, title: project.name, highlight: project.name, updatedAt: new Date(0), rank: rank(project.name) })),
        ...initiatives
          .filter((initiative) => isDemoActive(initiative) && (actor.role === "admin" || initiative.projectIds.some((id) => visibleProjectIds.has(id))) && `${initiative.name} ${initiative.summary}`.toLowerCase().includes(normalized))
          .map((initiative) => ({ type: "initiative" as const, resourceId: initiative.id, id: initiative.id, title: initiative.name, highlight: initiative.name, updatedAt: new Date(0), rank: rank(initiative.name) })),
      ].sort((left, right) => left.rank - right.rank || right.updatedAt.getTime() - left.updatedAt.getTime() || left.type.localeCompare(right.type) || left.resourceId.localeCompare(right.resourceId));
      const start = cursor ? Math.max(0, rows.findIndex((row) => row.type === cursor.type && row.resourceId === cursor.resourceId) + 1) : 0;
      const page = rows.slice(start, start + input.pageSize);
      return {
        records: page.map(mapSearchResult),
        nextCursor: rows.length > start + input.pageSize && page.length ? encodeSearchCursor(page.at(-1)!) : null,
      };
    }
    const rows = await createWorkRepository(getPrisma()).searchWorkspace({
      workspaceId: actor.workspaceId,
      teamIds: actor.teamIds,
      isAdmin: actor.role === "admin",
      query: input.query,
      take: input.pageSize,
      cursor,
    });
    const page = rows.slice(0, input.pageSize);
    return {
      records: page.map(mapSearchResult),
      nextCursor: rows.length > input.pageSize && page.length ? encodeSearchCursor(page.at(-1)!) : null,
    };
  },

  async dashboard(actor: TransitionActor, filter?: FilterAst) {
    if (!isPostgresMode()) {
      if (filter) compileIssueFilter(actor, filter);
      const visible = (await demoVisibleIssues(actor))
        .filter((issue) => !filter || matchesFilter(issue as unknown as Record<string, unknown>, filter))
        .sort((left, right) => filter
          ? compareFilterRecords(left as unknown as Record<string, unknown>, right as unknown as Record<string, unknown>, filter)
          : 0);
      const openByState = visible.reduce<Record<string, number>>((groups, issue) => ({ ...groups, [issue.stateId]: (groups[issue.stateId] ?? 0) + 1 }), {});
      const { projects, initiatives, workflow } = await getDemoState();
      const scopedProjectIds = new Set(visible.flatMap((issue) => issue.projectId ? [issue.projectId] : []));
      const visibleProjects = projects.filter((project) => isDemoActive(project) && (actor.role === "admin" || actor.teamIds.includes(project.teamId)) && (!filter || scopedProjectIds.has(project.id)));
      const visibleProjectIds = new Set(visibleProjects.map((project) => project.id));
      const visibleInitiatives = initiatives.filter((initiative) => isDemoActive(initiative) && (actor.role === "admin" || initiative.projectIds.some((projectId) => visibleProjectIds.has(projectId))));
      const allVisibleIssues = await demoVisibleIssues(actor);
      const stateCategories = new Map(workflow.states.map((state) => [state.id, state.category]));
      const projectEvidence = visibleProjects.map((project) => {
        const rollup = buildProjectRollup({
          projectId: project.id,
          progressMode: project.progressMode,
          manualProgress: project.progress,
          issues: allVisibleIssues.filter((issue) => issue.projectId === project.id).map((issue) => issueEvidence(issue, stateCategories.get(issue.stateId))),
        });
        return {
          project,
          rollup,
          initiativeEvidence: {
            id: project.id,
            version: (project as Project & DemoLifecycleRecord).version ?? 1,
            updatedAt: demoUpdatedAt(project).toISOString(),
            state: project.state,
            health: project.health,
            rollup,
          },
        };
      });
      return {
        openByState,
        issueIds: visible.map(({ id }) => id),
        total: visible.length,
        blockedCount: visible.filter((issue) => issue.blockedReason).length,
        completedCount: visible.filter((issue) => stateCategories.get(issue.stateId) === "completed").length,
        projects: projectEvidence.map(({ project, rollup }) => ({ id: project.id, name: project.name, progress: rollup.progress, health: project.health, rollup })),
        initiatives: visibleInitiatives.map((initiative) => {
          const rollup = buildInitiativeRollup({
            initiativeId: initiative.id,
            progressMode: initiative.progressMode,
            manualProgress: initiative.progress,
            projects: projectEvidence.filter(({ project }) => project.initiativeId === initiative.id).map(({ initiativeEvidence }) => initiativeEvidence),
          });
          return { id: initiative.id, name: initiative.name, progress: rollup.progress, rollup };
        }),
        flow: { wip: 0, throughput: 0, previousThroughput: 0, daily: [], dataQuality: "unavailable" as const },
      };
    }
    const prisma = getPrisma();
    const where: Prisma.IssueWhereInput = filter ? compileIssueFilter(actor, filter) : { workspaceId: actor.workspaceId, archivedAt: null, ...visibleTeamWhere(actor) };
    const from = new Date(Date.now() - 30 * 86_400_000);
    const previousFrom = new Date(from.getTime() - 30 * 86_400_000);
    const teamRows = await prisma.team.findMany({ where: { workspaceId: actor.workspaceId, isArchived: false, ...visibleTeamWhere(actor) }, select: { id: true, workflowId: true } });
    const teamIds = teamRows.map((team) => team.id);
    const [groups, issueIdentity, blockedCount, completedCount, projects, currentWip, throughput, previousThroughput] = await Promise.all([
      prisma.issue.groupBy({ by: ["stateId"], where, _count: { _all: true } }),
      prisma.issue.findMany({ where, orderBy: filter ? compileIssueOrder(filter) : [{ updatedAt: "desc" }, { id: "desc" }], select: { id: true } }),
      prisma.issue.count({ where: { ...where, blockedFromStateId: { not: null } } }),
      prisma.issue.count({ where: { ...where, state: { category: "completed" } } }),
      prisma.project.findMany({
        where: { workspaceId: actor.workspaceId, archivedAt: null, ...visibleTeamWhere(actor), ...(filter ? { issues: { some: where } } : {}) },
        select: {
          ...projectSummarySelect,
          issues: {
            where: { workspaceId: actor.workspaceId, archivedAt: null, ...visibleTeamWhere(actor) },
            select: { id: true, stateId: true, version: true, updatedAt: true, blockedFromStateId: true, state: { select: { category: true } } },
          },
        },
      }),
      prisma.issue.count({ where: { ...where, committedAt: { not: null }, deliveredAt: null, state: { category: { not: "cancelled" } } } }),
      prisma.issueFlowRun.count({ where: { workspaceId: actor.workspaceId, teamId: { in: teamIds }, ...(filter ? { issue: where } : {}), deliveredAt: { gte: from, lte: new Date() }, cancelledAt: null, dataQuality: "exact" } }),
      prisma.issueFlowRun.count({ where: { workspaceId: actor.workspaceId, teamId: { in: teamIds }, ...(filter ? { issue: where } : {}), deliveredAt: { gte: previousFrom, lt: from }, cancelledAt: null, dataQuality: "exact" } }),
    ]);
    const initiativeIds = projects.flatMap((project) => project.initiativeId ? [project.initiativeId] : []);
    const initiatives = await prisma.initiative.findMany({ where: filter ? { ...visibleInitiativeWhere(actor), id: { in: initiativeIds } } : visibleInitiativeWhere(actor), select: initiativeSummarySelect });
    const projectEvidence = projects.map((project) => {
      const rollup = buildProjectRollup({
        projectId: project.id,
        progressMode: project.progressMode,
        manualProgress: project.manualProgress,
        issues: project.issues.map((issue) => issueEvidence(issue)),
      });
      return {
        project,
        rollup,
        initiativeEvidence: {
          id: project.id,
          version: project.version,
          updatedAt: project.updatedAt.toISOString(),
          state: project.state,
          health: project.health,
          rollup,
        },
      };
    });
    const dailyRows = filter ? [] : await prisma.kanbanMetricDaily.findMany({ where: { workspaceId: actor.workspaceId, teamId: { in: teamIds }, reportingDate: { gte: from } }, select: { teamId: true, workflowId: true, reportingDate: true, stateId: true, classOfService: true, endOfDayWip: true, arrivals: true, commitments: true, deliveries: true, cancellations: true, blockedItems: true, accumulatedBlockedSeconds: true, dataQuality: true, lastObservedAt: true }, orderBy: [{ reportingDate: "asc" }, { teamId: "asc" }, { stateId: "asc" }, { classOfService: "asc" }, { lastObservedAt: "asc" }] });
    const daily = consolidateDailyMetrics(dailyRows);
    const dataQuality = dailyRows.some((row) => row.dataQuality === "unavailable") ? "unavailable" as const : dailyRows.some((row) => row.dataQuality === "estimated") ? "estimated" as const : dailyRows.length ? "exact" as const : "unavailable" as const;
    return {
      openByState: Object.fromEntries(groups.map((group) => [group.stateId, group._count._all])),
      issueIds: issueIdentity.map(({ id }) => id),
      total: issueIdentity.length,
      blockedCount,
      completedCount,
      projects: projectEvidence.map(({ project, rollup }) => ({ id: project.id, name: project.name, progress: rollup.progress, health: project.health, rollup })),
      initiatives: initiatives.map((initiative) => {
        const rollup = buildInitiativeRollup({
          initiativeId: initiative.id,
          progressMode: initiative.progressMode,
          manualProgress: initiative.manualProgress,
          projects: projectEvidence.filter(({ project }) => project.initiativeId === initiative.id).map(({ initiativeEvidence }) => initiativeEvidence),
        });
        return { id: initiative.id, name: initiative.name, progress: rollup.progress, rollup };
      }),
      flow: { wip: currentWip, throughput, previousThroughput, daily: daily.map((metric) => ({ date: metric.date, wip: metric.wip, arrivals: metric.arrivals, commitments: metric.commitments, deliveries: metric.deliveries, cancellations: metric.cancellations, blockedItems: metric.blockedItems, blockedSeconds: metric.blockedSeconds })), dataQuality },
    };
  },

  async getProject(actor: TransitionActor, id: string) {
    if (!isPostgresMode()) {
      const { projects, workflow } = await getDemoState();
      const project = projects.find((candidate) => candidate.id === id && isDemoActive(candidate) && (actor.role === "admin" || actor.teamIds.includes(candidate.teamId)));
      if (!project) throw Object.assign(new Error("Project was not found."), { code: "NOT_FOUND" });
      const issues = (await demoVisibleIssues(actor)).filter((issue) => issue.projectId === id);
      const stateCategories = new Map(workflow.states.map((state) => [state.id, state.category]));
      const rollup = buildProjectRollup({
        projectId: project.id,
        progressMode: project.progressMode,
        manualProgress: project.progress,
        issues: issues.map((issue) => issueEvidence(issue, stateCategories.get(issue.stateId))),
      });
      const currentSnapshot = buildProjectUpdateSourceSnapshot({
        capturedAt: new Date().toISOString(),
        project: {
          id: project.id,
          version: (project as Project & DemoLifecycleRecord).version ?? 1,
          state: project.state,
          health: project.health,
          updatedAt: demoUpdatedAt(project).toISOString(),
        },
        rollup,
        milestones: [],
        risks: [],
        decisions: [],
      });
      const updates = demoProjectUpdates.filter((update) => update.workspaceId === actor.workspaceId && update.projectId === project.id).sort((left, right) => right.createdAt.localeCompare(left.createdAt));
      return {
        ...project,
        version: (project as Project & DemoLifecycleRecord).version ?? 1,
        updatedAt: demoUpdatedAt(project).toISOString(),
        progress: rollup.progress,
        rollup,
        currentSnapshotVersion: currentSnapshot.datasetVersion,
        updateStaleness: evaluateProjectUpdateStaleness(updates[0], currentSnapshot.datasetVersion),
        latestUpdate: updates[0] ?? null,
        updates,
        milestones: [],
        risks: [],
        decisions: [],
        issues,
      };
    }
    const prisma = getPrisma();
    const project = await createWorkRepository(prisma).findProject(
      { id, workspaceId: actor.workspaceId, archivedAt: null, ...visibleTeamWhere(actor) },
      { workspaceId: actor.workspaceId, archivedAt: null, ...visibleTeamWhere(actor) },
    );
    if (!project) throw Object.assign(new Error("Project was not found."), { code: "NOT_FOUND" });
    const [milestones, risks, decisions, updates] = await Promise.all([prisma.projectMilestone.findMany({ where: { projectId: id, workspaceId: actor.workspaceId }, orderBy: { targetDate: "asc" } }), prisma.projectRisk.findMany({ where: { projectId: id, workspaceId: actor.workspaceId }, orderBy: { createdAt: "desc" } }), prisma.projectDecision.findMany({ where: { projectId: id, workspaceId: actor.workspaceId }, orderBy: { createdAt: "desc" } }), prisma.projectUpdate.findMany({ where: { projectId: id, workspaceId: actor.workspaceId }, orderBy: { createdAt: "desc" }, take: 20 })]);
    const rollup = buildProjectRollup({
      projectId: project.id,
      progressMode: project.progressMode,
      manualProgress: project.manualProgress,
      issues: project.issues.map((issue) => issueEvidence(issue)),
    });
    const currentSnapshot = buildProjectUpdateSourceSnapshot({
      capturedAt: new Date().toISOString(),
      project: {
        id: project.id,
        version: project.version,
        state: project.state,
        health: project.health,
        updatedAt: project.updatedAt.toISOString(),
      },
      rollup,
      milestones: milestones as unknown as Array<Record<string, unknown>>,
      risks: risks as unknown as Array<Record<string, unknown>>,
      decisions: decisions as unknown as Array<Record<string, unknown>>,
    });
    return {
      ...mapProject(project),
      progress: rollup.progress,
      rollup,
      currentSnapshotVersion: currentSnapshot.datasetVersion,
      updateStaleness: evaluateProjectUpdateStaleness(updates[0] ? { ...updates[0], createdAt: updates[0].createdAt } : null, currentSnapshot.datasetVersion),
      latestUpdate: updates[0] ?? null,
      description: textFromJson(project.description),
      createdAt: project.createdAt.toISOString(),
      team: project.team,
      workflow: project.workflow,
      initiative: project.initiative,
      issues: project.issues.map(mapIssue),
      milestones,
      risks,
      decisions,
      updates,
    };
  },

  async createProject(actor: TransitionActor, input: { teamId: string; workflowId: string; initiativeId?: string; name: string; description?: string; state?: string; health?: string; startDate?: string; targetDate?: string; progressMode?: "manual" | "automatic"; manualProgress?: number }, requestId: string, idempotencyKey?: string) {
    assertTeamAccess(actor, actor.workspaceId, input.teamId, "issue.write");
    if (actor.role !== "admin" && effectiveTeamRole(actor, input.teamId) !== "manager") throw Object.assign(new Error("A team manager or workspace administrator is required."), { code: "FORBIDDEN" });
    if (!isPostgresMode()) {
      const { projects, teams, workflow, initiatives } = await getDemoState();
      const team = teams.find((candidate) => candidate.id === input.teamId && candidate.workflowId === input.workflowId);
      if (!team || workflow.id !== input.workflowId) throw Object.assign(new Error("The team and workflow are not available."), { code: "FORBIDDEN" });
      if (input.initiativeId && !initiatives.some((initiative) => initiative.id === input.initiativeId && isDemoActive(initiative))) {
        throw Object.assign(new Error("The initiative is not available."), { code: "FORBIDDEN" });
      }
      const now = new Date().toISOString();
      const project = { id: crypto.randomUUID(), version: 1, name: input.name, summary: input.description ?? "", teamId: input.teamId, initiativeId: input.initiativeId, state: (input.state ?? "planned") as Project["state"], health: (input.health ?? "on_track") as Project["health"], owner: unassignedPerson, startDate: input.startDate ?? "", targetDate: input.targetDate ?? "", progressMode: input.progressMode ?? "automatic" as const, progress: input.manualProgress ?? 0, updatedAt: now };
      projects.push(project);
      return project;
    }
    const prisma = getPrisma();
    return prisma.$transaction(async (tx) => {
      const team = await tx.team.findFirst({ where: { id: input.teamId, workspaceId: actor.workspaceId, workflowId: input.workflowId, isArchived: false }, select: { id: true } });
      if (!team) throw Object.assign(new Error("The team and workflow are not available."), { code: "FORBIDDEN" });
      if (input.initiativeId) {
        const initiative = await tx.initiative.findFirst({ where: { id: input.initiativeId, workspaceId: actor.workspaceId, archivedAt: null }, select: { id: true } });
        if (!initiative) throw Object.assign(new Error("The initiative is not available."), { code: "FORBIDDEN" });
      }
      const payloadHash = createHash("sha256").update(JSON.stringify(input)).digest("hex");
      if (idempotencyKey) {
        const replay = await findValidIdempotencyReplay(tx, { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: idempotencyKey });
        if (replay) {
          if (replay.payloadHash !== payloadHash) throw Object.assign(new Error("The idempotency key was already used with a different request."), { code: "CONFLICT" });
          return JSON.parse(JSON.stringify(replay.response)) as CanonicalProject;
        }
      }
      const row = await tx.project.create({
        data: { workspaceId: actor.workspaceId, teamId: input.teamId, workflowId: input.workflowId, initiativeId: input.initiativeId, name: input.name, description: { text: input.description ?? "" }, state: input.state ?? "planned", health: input.health ?? "on_track", startDate: input.startDate ? new Date(input.startDate) : undefined, targetDate: input.targetDate ? new Date(input.targetDate) : undefined, progressMode: input.progressMode ?? "automatic", manualProgress: input.manualProgress },
        select: projectSummarySelect,
      });
      const project = mapProject(row);
      await tx.activity.create({ data: { workspaceId: actor.workspaceId, actorId: actor.userId, eventType: "project.created", newValue: { projectId: project.id }, requestId } });
      await tx.auditEvent.create({ data: { workspaceId: actor.workspaceId, actorId: actor.userId, action: "project.created", resourceType: "project", resourceId: project.id, requestId, metadata: { teamId: input.teamId } } });
      await tx.outboxEvent.create({ data: { workspaceId: actor.workspaceId, eventType: "project.created", aggregateType: "project", aggregateId: project.id, payload: { projectId: project.id }, deduplicationKey: `project-created:${project.id}` } });
      if (idempotencyKey) await tx.idempotencyKey.create({ data: { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: idempotencyKey, payloadHash, response: JSON.parse(JSON.stringify(project)) as Prisma.InputJsonValue, expiresAt: idempotencyRetentionUntil() } });
      return project;
    });
  },

  async updateProject(actor: TransitionActor, id: string, version: number, patch: { name?: string; description?: string; state?: string; health?: string; targetDate?: string | null; progressMode?: "manual" | "automatic"; manualProgress?: number | null; archived?: boolean }, requestId: string, idempotencyKey?: string) {
    if (!isPostgresMode()) {
      const { projects } = await getDemoState();
      const project = projects.find((candidate) => candidate.id === id && (actor.role === "admin" || actor.teamIds.includes(candidate.teamId)));
      if (!project) throw Object.assign(new Error("Project was not found."), { code: "NOT_FOUND" });
      assertTeamAccess(actor, actor.workspaceId, project.teamId, "issue.write");
      if (actor.role !== "admin" && effectiveTeamRole(actor, project.teamId) !== "manager") throw Object.assign(new Error("A team manager or workspace administrator is required."), { code: "FORBIDDEN" });
      const versioned = project as Project & DemoLifecycleRecord;
      if ((versioned.version ?? 1) !== version) throw Object.assign(new Error("The project changed after this request was prepared."), { code: "CONFLICT", details: { expectedVersion: version, currentVersion: versioned.version ?? 1 } });
      if (!isDemoActive(project) && patch.archived !== false) throw Object.assign(new Error("Project was not found."), { code: "NOT_FOUND" });
      if (patch.name) project.name = patch.name;
      if (patch.description !== undefined) project.summary = patch.description;
      if (patch.state) project.state = patch.state as typeof project.state;
      if (patch.health) project.health = patch.health as typeof project.health;
      if (patch.targetDate !== undefined) project.targetDate = patch.targetDate ?? "";
      if (patch.progressMode !== undefined) project.progressMode = patch.progressMode;
      if (patch.manualProgress !== undefined) project.progress = patch.manualProgress ?? project.progress;
      if (patch.archived !== undefined) versioned.archivedAt = patch.archived ? new Date().toISOString() : undefined;
      versioned.version = version + 1;
      versioned.updatedAt = new Date().toISOString();
      return versioned;
    }
    const prisma = getPrisma();
    return prisma.$transaction(async (tx) => {
      const current = await tx.project.findFirst({ where: { id, workspaceId: actor.workspaceId, ...visibleTeamWhere(actor) } });
      if (!current) throw Object.assign(new Error("Project was not found."), { code: "NOT_FOUND" });
      assertTeamAccess(actor, actor.workspaceId, current.teamId, "issue.write");
      if (actor.role !== "admin" && effectiveTeamRole(actor, current.teamId) !== "manager") throw Object.assign(new Error("A team manager or workspace administrator is required."), { code: "FORBIDDEN" });
      const payloadHash = createHash("sha256").update(JSON.stringify({ id, version, patch })).digest("hex");
      if (idempotencyKey) {
        const replay = await findValidIdempotencyReplay(tx, { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: idempotencyKey });
        if (replay) {
          if (replay.payloadHash !== payloadHash) throw Object.assign(new Error("The idempotency key was already used with a different request."), { code: "CONFLICT" });
          return JSON.parse(JSON.stringify(replay.response)) as CanonicalProject;
        }
      }
      if (current.archivedAt && patch.archived !== false) throw Object.assign(new Error("Project was not found."), { code: "NOT_FOUND" });
      if (current.version !== version) throw Object.assign(new Error("The project changed after this request was prepared."), { code: "CONFLICT", details: { expectedVersion: version, currentVersion: current.version } });
      const row = await tx.project.update({
        where: { id },
        data: { name: patch.name, description: patch.description === undefined ? undefined : { text: patch.description }, state: patch.state, health: patch.health, targetDate: patch.targetDate === undefined ? undefined : patch.targetDate ? new Date(patch.targetDate) : null, progressMode: patch.progressMode, manualProgress: patch.manualProgress, archivedAt: patch.archived === undefined ? undefined : patch.archived ? new Date() : null, version: { increment: 1 } },
        select: projectSummarySelect,
      });
      const updated = mapProject(row);
      const fields = Object.keys(patch);
      await tx.activity.create({ data: { workspaceId: actor.workspaceId, actorId: actor.userId, eventType: "project.updated", newValue: { projectId: id, fields }, requestId } });
      await tx.auditEvent.create({ data: { workspaceId: actor.workspaceId, actorId: actor.userId, action: "project.updated", resourceType: "project", resourceId: id, requestId, metadata: { teamId: current.teamId, fields } } });
      await tx.outboxEvent.create({ data: { workspaceId: actor.workspaceId, eventType: "project.updated", aggregateType: "project", aggregateId: id, payload: { projectId: id, fields }, deduplicationKey: `project-updated:${requestId}` } });
      if (idempotencyKey) await tx.idempotencyKey.create({ data: { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: idempotencyKey, payloadHash, response: JSON.parse(JSON.stringify(updated)) as Prisma.InputJsonValue, expiresAt: idempotencyRetentionUntil() } });
      return updated;
    });
  },

  async getInitiative(actor: TransitionActor, id: string) {
    if (!isPostgresMode()) {
      const { initiatives, projects, issues, workflow } = await getDemoState();
      const visibleProjects = projects.filter((project) => isDemoActive(project) && project.initiativeId === id && (actor.role === "admin" || actor.teamIds.includes(project.teamId)));
      const initiative = initiatives.find((candidate) => candidate.id === id && isDemoActive(candidate) && (actor.role === "admin" || visibleProjects.length > 0));
      if (!initiative) throw Object.assign(new Error("Initiative was not found."), { code: "NOT_FOUND" });
      const stateCategories = new Map(workflow.states.map((state) => [state.id, state.category]));
      const projectDetails = visibleProjects.map((project) => {
        const projectIssues = issues.filter((issue) => issue.projectId === project.id && (actor.role === "admin" || actor.teamIds.includes(issue.teamId)));
        const rollup = buildProjectRollup({
          projectId: project.id,
          progressMode: project.progressMode,
          manualProgress: project.progress,
          issues: projectIssues.map((issue) => issueEvidence(issue, stateCategories.get(issue.stateId))),
        });
        return { ...project, progress: rollup.progress, rollup, issues: projectIssues };
      });
      const rollup = buildInitiativeRollup({
        initiativeId: initiative.id,
        progressMode: initiative.progressMode,
        manualProgress: initiative.progress,
        projects: projectDetails.map((project) => ({
          id: project.id,
          version: (project as Project & DemoLifecycleRecord).version ?? 1,
          updatedAt: demoUpdatedAt(project).toISOString(),
          state: project.state,
          health: project.health,
          rollup: project.rollup,
        })),
      });
      return {
        ...initiative,
        version: (initiative as Initiative & DemoLifecycleRecord).version ?? 1,
        updatedAt: demoUpdatedAt(initiative).toISOString(),
        progress: rollup.progress,
        rollup,
        projects: projectDetails,
      };
    }
    const prisma = getPrisma();
    const initiative = await createWorkRepository(prisma).findInitiative(
      { id, ...visibleInitiativeWhere(actor) },
      { workspaceId: actor.workspaceId, archivedAt: null, ...visibleTeamWhere(actor) },
      { workspaceId: actor.workspaceId, archivedAt: null, ...visibleTeamWhere(actor) },
    );
    if (!initiative) throw Object.assign(new Error("Initiative was not found."), { code: "NOT_FOUND" });
    const projectDetails = initiative.projects.map((project) => {
      const rollup = buildProjectRollup({
        projectId: project.id,
        progressMode: project.progressMode,
        manualProgress: project.manualProgress,
        issues: project.issues.map((issue) => issueEvidence(issue)),
      });
      return {
        ...mapProject(project),
        progress: rollup.progress,
        rollup,
        description: textFromJson(project.description),
        createdAt: project.createdAt.toISOString(),
        team: project.team,
        issues: project.issues.map(mapIssue),
      };
    });
    const rollup = buildInitiativeRollup({
      initiativeId: initiative.id,
      progressMode: initiative.progressMode,
      manualProgress: initiative.manualProgress,
      projects: projectDetails.map((project) => ({
        id: project.id,
        version: project.version,
        updatedAt: project.updatedAt,
        state: project.state,
        health: project.health,
        rollup: project.rollup,
      })),
    });
    return {
      ...mapInitiative(initiative),
      progress: rollup.progress,
      rollup,
      description: textFromJson(initiative.description),
      createdAt: initiative.createdAt.toISOString(),
      projects: projectDetails,
    };
  },

  async createInitiative(actor: TransitionActor, input: { name: string; description?: string; state?: string; startDate?: string; targetDate?: string; progressMode?: "manual" | "automatic"; manualProgress?: number }, requestId: string, idempotencyKey?: string) {
    if (actor.role !== "admin") throw Object.assign(new Error("A workspace administrator is required to create initiatives."), { code: "FORBIDDEN" });
    if (!isPostgresMode()) {
      const { initiatives } = await getDemoState();
      const initiative = { id: crypto.randomUUID(), version: 1, name: input.name, summary: input.description ?? "", state: (input.state ?? "planned") as Initiative["state"], owner: unassignedPerson, startDate: input.startDate ?? "", targetDate: input.targetDate ?? "", progressMode: input.progressMode ?? "automatic" as const, progress: input.manualProgress ?? 0, projectIds: [], updatedAt: new Date().toISOString() };
      initiatives.push(initiative);
      return initiative;
    }
    const prisma = getPrisma();
    return prisma.$transaction(async (tx) => {
      const payloadHash = createHash("sha256").update(JSON.stringify(input)).digest("hex");
      if (idempotencyKey) {
        const replay = await findValidIdempotencyReplay(tx, { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: idempotencyKey });
        if (replay) {
          if (replay.payloadHash !== payloadHash) throw Object.assign(new Error("The idempotency key was already used with a different request."), { code: "CONFLICT" });
          return JSON.parse(JSON.stringify(replay.response)) as CanonicalInitiative;
        }
      }
      const row = await tx.initiative.create({
        data: { workspaceId: actor.workspaceId, name: input.name, description: { text: input.description ?? "" }, state: input.state ?? "planned", startDate: input.startDate ? new Date(input.startDate) : undefined, targetDate: input.targetDate ? new Date(input.targetDate) : undefined, progressMode: input.progressMode ?? "automatic", manualProgress: input.manualProgress },
        select: { ...initiativeSummarySelect, projects: { select: { id: true } } },
      });
      const initiative = mapInitiative(row);
      await tx.activity.create({ data: { workspaceId: actor.workspaceId, actorId: actor.userId, eventType: "initiative.created", newValue: { initiativeId: initiative.id }, requestId } });
      await tx.auditEvent.create({ data: { workspaceId: actor.workspaceId, actorId: actor.userId, action: "initiative.created", resourceType: "initiative", resourceId: initiative.id, requestId, metadata: {} } });
      await tx.outboxEvent.create({ data: { workspaceId: actor.workspaceId, eventType: "initiative.created", aggregateType: "initiative", aggregateId: initiative.id, payload: { initiativeId: initiative.id }, deduplicationKey: `initiative-created:${initiative.id}` } });
      if (idempotencyKey) await tx.idempotencyKey.create({ data: { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: idempotencyKey, payloadHash, response: JSON.parse(JSON.stringify(initiative)) as Prisma.InputJsonValue, expiresAt: idempotencyRetentionUntil() } });
      return initiative;
    });
  },

  async updateInitiative(actor: TransitionActor, id: string, version: number, patch: { name?: string; description?: string; state?: string; targetDate?: string | null; progressMode?: "manual" | "automatic"; manualProgress?: number | null; archived?: boolean }, requestId: string, idempotencyKey?: string) {
    if (actor.role !== "admin") throw Object.assign(new Error("A workspace administrator is required to update initiatives."), { code: "FORBIDDEN" });
    if (!isPostgresMode()) {
      const { initiatives } = await getDemoState();
      const initiative = initiatives.find((candidate) => candidate.id === id);
      if (!initiative) throw Object.assign(new Error("Initiative was not found."), { code: "NOT_FOUND" });
      const versioned = initiative as Initiative & DemoLifecycleRecord;
      if ((versioned.version ?? 1) !== version) throw Object.assign(new Error("The initiative changed after this request was prepared."), { code: "CONFLICT", details: { expectedVersion: version, currentVersion: versioned.version ?? 1 } });
      if (!isDemoActive(initiative) && patch.archived !== false) throw Object.assign(new Error("Initiative was not found."), { code: "NOT_FOUND" });
      if (patch.name) initiative.name = patch.name;
      if (patch.description !== undefined) initiative.summary = patch.description;
      if (patch.state) initiative.state = patch.state as typeof initiative.state;
      if (patch.targetDate !== undefined) initiative.targetDate = patch.targetDate ?? "";
      if (patch.progressMode !== undefined) initiative.progressMode = patch.progressMode;
      if (patch.manualProgress !== undefined) initiative.progress = patch.manualProgress ?? initiative.progress;
      if (patch.archived !== undefined) versioned.archivedAt = patch.archived ? new Date().toISOString() : undefined;
      versioned.version = version + 1;
      versioned.updatedAt = new Date().toISOString();
      return versioned;
    }
    const prisma = getPrisma();
    return prisma.$transaction(async (tx) => {
      const current = await tx.initiative.findFirst({ where: { id, workspaceId: actor.workspaceId } });
      if (!current) throw Object.assign(new Error("Initiative was not found."), { code: "NOT_FOUND" });
      const payloadHash = createHash("sha256").update(JSON.stringify({ id, version, patch })).digest("hex");
      if (idempotencyKey) {
        const replay = await findValidIdempotencyReplay(tx, { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: idempotencyKey });
        if (replay) {
          if (replay.payloadHash !== payloadHash) throw Object.assign(new Error("The idempotency key was already used with a different request."), { code: "CONFLICT" });
          return JSON.parse(JSON.stringify(replay.response)) as CanonicalInitiative;
        }
      }
      if (current.archivedAt && patch.archived !== false) throw Object.assign(new Error("Initiative was not found."), { code: "NOT_FOUND" });
      if (current.version !== version) throw Object.assign(new Error("The initiative changed after this request was prepared."), { code: "CONFLICT", details: { expectedVersion: version, currentVersion: current.version } });
      const row = await tx.initiative.update({
        where: { id },
        data: { name: patch.name, description: patch.description === undefined ? undefined : { text: patch.description }, state: patch.state, targetDate: patch.targetDate === undefined ? undefined : patch.targetDate ? new Date(patch.targetDate) : null, progressMode: patch.progressMode, manualProgress: patch.manualProgress, archivedAt: patch.archived === undefined ? undefined : patch.archived ? new Date() : null, version: { increment: 1 } },
        select: { ...initiativeSummarySelect, projects: { where: { workspaceId: actor.workspaceId, archivedAt: null }, select: { id: true } } },
      });
      const updated = mapInitiative(row);
      const fields = Object.keys(patch);
      await tx.activity.create({ data: { workspaceId: actor.workspaceId, actorId: actor.userId, eventType: "initiative.updated", newValue: { initiativeId: id, fields }, requestId } });
      await tx.auditEvent.create({ data: { workspaceId: actor.workspaceId, actorId: actor.userId, action: "initiative.updated", resourceType: "initiative", resourceId: id, requestId, metadata: { fields } } });
      await tx.outboxEvent.create({ data: { workspaceId: actor.workspaceId, eventType: "initiative.updated", aggregateType: "initiative", aggregateId: id, payload: { initiativeId: id, fields }, deduplicationKey: `initiative-updated:${requestId}` } });
      if (idempotencyKey) await tx.idempotencyKey.create({ data: { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: idempotencyKey, payloadHash, response: JSON.parse(JSON.stringify(updated)) as Prisma.InputJsonValue, expiresAt: idempotencyRetentionUntil() } });
      return updated;
    });
  },

  async createProjectUpdate(actor: TransitionActor, projectId: string, input: ProjectUpdateInput, requestId: string, idempotencyKey?: string) {
    if (!isPostgresMode()) {
      const { projects, issues, workflow } = await getDemoState();
      const project = projects.find((candidate) => candidate.id === projectId && isDemoActive(candidate) && (actor.role === "admin" || actor.teamIds.includes(candidate.teamId)));
      if (!project) throw Object.assign(new Error("Project was not found."), { code: "NOT_FOUND" });
      assertTeamAccess(actor, actor.workspaceId, project.teamId, "issue.write");
      if (actor.role !== "admin" && effectiveTeamRole(actor, project.teamId) !== "manager") {
        throw Object.assign(new Error("A team manager or workspace administrator is required."), { code: "FORBIDDEN" });
      }
      const now = new Date().toISOString();
      const versioned = project as Project & DemoLifecycleRecord;
      const previousHealth = project.health;
      project.health = input.health;
      versioned.version = (versioned.version ?? 1) + 1;
      versioned.updatedAt = now;
      const stateCategories = new Map(workflow.states.map((state) => [state.id, state.category]));
      const rollup = buildProjectRollup({
        projectId,
        progressMode: project.progressMode,
        manualProgress: project.progress,
        issues: issues.filter((issue) => issue.projectId === projectId).map((issue) => issueEvidence(issue, stateCategories.get(issue.stateId))),
      });
      const sourceSnapshot = buildProjectUpdateSourceSnapshot({
        capturedAt: now,
        project: { id: project.id, version: versioned.version, state: project.state, health: project.health, updatedAt: now },
        rollup,
        milestones: [],
        risks: [],
        decisions: [],
      });
      const update = {
        id: crypto.randomUUID(),
        workspaceId: actor.workspaceId,
        projectId,
        sourceSnapshot,
        health: input.health,
        changeSummary: input.changeSummary,
        confidence: input.confidence,
        decisionsNeeded: input.decisionsNeeded,
        ownerIds: input.ownerIds,
        followUpAt: input.followUpAt,
        createdBy: actor.userId,
        createdAt: now,
        healthTransition: { from: previousHealth, to: input.health },
      };
      demoProjectUpdates.push(update);
      return update;
    }
    const prisma = getPrisma();
    return prisma.$transaction(async (tx) => {
      const project = await tx.project.findFirst({
        where: { id: projectId, workspaceId: actor.workspaceId, archivedAt: null, ...visibleTeamWhere(actor) },
        select: {
          id: true,
          teamId: true,
          version: true,
          state: true,
          health: true,
          updatedAt: true,
          progressMode: true,
          manualProgress: true,
          issues: {
            where: { workspaceId: actor.workspaceId, archivedAt: null },
            select: { id: true, stateId: true, version: true, updatedAt: true, blockedFromStateId: true, state: { select: { category: true } } },
            orderBy: { id: "asc" },
          },
        },
      });
      if (!project) throw Object.assign(new Error("Project was not found."), { code: "NOT_FOUND" });
      assertTeamAccess(actor, actor.workspaceId, project.teamId, "issue.write");
      if (actor.role !== "admin" && effectiveTeamRole(actor, project.teamId) !== "manager") {
        throw Object.assign(new Error("A team manager or workspace administrator is required."), { code: "FORBIDDEN" });
      }
      const payloadHash = createHash("sha256").update(JSON.stringify({ projectId, input })).digest("hex");
      if (idempotencyKey) {
        const replay = await findValidIdempotencyReplay(tx, { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: idempotencyKey });
        if (replay) {
          if (replay.payloadHash !== payloadHash) throw Object.assign(new Error("The idempotency key was already used with a different request."), { code: "CONFLICT" });
          return JSON.parse(JSON.stringify(replay.response));
        }
      }
      const uniqueOwnerIds = [...new Set(input.ownerIds)];
      if (uniqueOwnerIds.length) {
        const memberships = await tx.membership.findMany({
          where: { workspaceId: actor.workspaceId, userId: { in: uniqueOwnerIds }, status: "active" },
          select: { userId: true },
        });
        if (memberships.length !== uniqueOwnerIds.length) {
          throw Object.assign(new Error("Every update owner must be an active workspace member."), { code: "VALIDATION_FAILED" });
        }
      }
      const [milestones, risks, decisions] = await Promise.all([
        tx.projectMilestone.findMany({ where: { projectId, workspaceId: actor.workspaceId }, orderBy: [{ targetDate: "asc" }, { id: "asc" }] }),
        tx.projectRisk.findMany({ where: { projectId, workspaceId: actor.workspaceId }, orderBy: [{ createdAt: "desc" }, { id: "asc" }] }),
        tx.projectDecision.findMany({ where: { projectId, workspaceId: actor.workspaceId }, orderBy: [{ createdAt: "desc" }, { id: "asc" }] }),
      ]);
      const rollup = buildProjectRollup({
        projectId,
        progressMode: project.progressMode,
        manualProgress: project.manualProgress,
        issues: project.issues.map((issue) => issueEvidence(issue)),
      });
      const updatedProject = await tx.project.update({
        where: { id: projectId },
        data: {
          health: input.health,
          computedProgress: project.progressMode === "automatic" ? rollup.progress : undefined,
          version: { increment: 1 },
        },
        select: { id: true, version: true, state: true, health: true, updatedAt: true },
      });
      const sourceSnapshot = buildProjectUpdateSourceSnapshot({
        capturedAt: updatedProject.updatedAt.toISOString(),
        project: {
          id: updatedProject.id,
          version: updatedProject.version,
          state: updatedProject.state,
          health: updatedProject.health,
          updatedAt: updatedProject.updatedAt.toISOString(),
        },
        rollup,
        milestones: milestones as unknown as Array<Record<string, unknown>>,
        risks: risks as unknown as Array<Record<string, unknown>>,
        decisions: decisions as unknown as Array<Record<string, unknown>>,
      });
      const update = await tx.projectUpdate.create({
        data: {
          workspaceId: actor.workspaceId,
          projectId,
          sourceSnapshot: sourceSnapshot as unknown as Prisma.InputJsonValue,
          health: input.health,
          changeSummary: input.changeSummary,
          confidence: input.confidence,
          decisionsNeeded: input.decisionsNeeded as Prisma.InputJsonValue,
          ownerIds: uniqueOwnerIds as Prisma.InputJsonValue,
          followUpAt: input.followUpAt ? new Date(input.followUpAt) : undefined,
          createdBy: actor.userId,
        },
      });
      const healthTransition = { from: project.health, to: updatedProject.health };
      await tx.activity.create({
        data: {
          workspaceId: actor.workspaceId,
          actorId: actor.userId,
          eventType: "project.update.created",
          oldValue: { projectId, health: project.health, version: project.version },
          newValue: { projectId, updateId: update.id, health: updatedProject.health, version: updatedProject.version, datasetVersion: sourceSnapshot.datasetVersion },
          requestId,
        },
      });
      await tx.auditEvent.create({
        data: {
          workspaceId: actor.workspaceId,
          actorId: actor.userId,
          action: "project.update.created",
          resourceType: "project_update",
          resourceId: update.id,
          requestId,
          metadata: { projectId, teamId: project.teamId, healthTransition, datasetVersion: sourceSnapshot.datasetVersion },
        },
      });
      await tx.outboxEvent.create({
        data: {
          workspaceId: actor.workspaceId,
          eventType: "project.update.created",
          aggregateType: "project_update",
          aggregateId: update.id,
          payload: { projectId, updateId: update.id, healthTransition, datasetVersion: sourceSnapshot.datasetVersion },
          deduplicationKey: `project-update-created:${update.id}`,
        },
      });
      const response = { ...update, sourceSnapshot, healthTransition };
      if (idempotencyKey) {
        await tx.idempotencyKey.create({
          data: {
            workspaceId: actor.workspaceId,
            actorId: actor.userId,
            keyHash: idempotencyKey,
            payloadHash,
            response: JSON.parse(JSON.stringify(response)) as Prisma.InputJsonValue,
            expiresAt: idempotencyRetentionUntil(),
          },
        });
      }
      return response;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  },
};
