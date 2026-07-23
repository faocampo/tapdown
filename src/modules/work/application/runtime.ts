import { createHash } from "node:crypto";
import { Prisma } from "@/generated/prisma/client";
import { getPrisma } from "@/lib/db";
import { assertAuthorized, assertTeamAccess, effectiveTeamRole } from "@/lib/auth/authorization";
import type { TransitionActor } from "@/modules/kanban/domain/types";
import type { Issue, Person } from "../domain/types";
import type { IssueCreateInput } from "./schemas";
import { matchesFilter, type FilterAst } from "./filter";
import { compileInitiativeFilter, compileIssueFilter, compileProjectFilter } from "./query-compiler";
import { findValidIdempotencyReplay, idempotencyRetentionUntil } from "@/lib/idempotency";
import { createWorkRepository, issueInclude, type IssueRow } from "../infrastructure/repositories";

const isPostgresMode = () => process.env.KANBAN_PERSISTENCE_MODE === "postgres";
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

function visibleTeamWhere(actor: TransitionActor) {
  return actor.role === "admin" ? {} : { teamId: { in: actor.teamIds } };
}

async function demoVisibleIssues(actor: TransitionActor) {
  const { issues } = await getDemoState();
  return issues.filter((issue) => actor.role === "admin" || actor.teamIds.includes(issue.teamId));
}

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

  async listProjects(actor: TransitionActor, filter?: FilterAst) {
    if (filter) compileProjectFilter(actor, filter);
    if (!isPostgresMode()) { const { projects } = await getDemoState(); return projects.filter((project) => (actor.role === "admin" || actor.teamIds.includes(project.teamId)) && (!filter || matchesFilter(project as unknown as Record<string, unknown>, filter))); }
    const rows = await getPrisma().project.findMany({ where: filter ? compileProjectFilter(actor, filter) : { workspaceId: actor.workspaceId, archivedAt: null, ...visibleTeamWhere(actor) }, orderBy: [{ updatedAt: "desc" }, { id: "desc" }], select: { id: true, teamId: true, initiativeId: true, name: true, description: true, state: true, health: true, startDate: true, targetDate: true, progressMode: true, manualProgress: true, computedProgress: true } });
    return rows.map((row) => ({ id: row.id, name: row.name, summary: textFromJson(row.description), teamId: row.teamId, initiativeId: row.initiativeId ?? undefined, state: row.state as "planned" | "active" | "paused" | "completed" | "cancelled", health: row.health as "on_track" | "at_risk" | "off_track", owner: unassignedPerson, startDate: row.startDate?.toISOString().slice(0, 10) ?? "", targetDate: row.targetDate?.toISOString().slice(0, 10) ?? "", progressMode: row.progressMode, progress: row.progressMode === "manual" ? row.manualProgress ?? 0 : row.computedProgress }));
  },

  async listInitiatives(actor: TransitionActor, filter?: FilterAst) {
    if (filter) compileInitiativeFilter(actor, filter);
    if (!isPostgresMode()) return (await getDemoState()).initiatives.filter((initiative) => !filter || matchesFilter(initiative as unknown as Record<string, unknown>, filter));
    const rows = await getPrisma().initiative.findMany({ where: filter ? compileInitiativeFilter(actor, filter) : { workspaceId: actor.workspaceId, archivedAt: null }, include: { projects: { select: { id: true } } }, orderBy: [{ updatedAt: "desc" }, { id: "desc" }] });
    return rows.map((row) => ({ id: row.id, name: row.name, summary: textFromJson(row.description), state: row.state as "planned" | "active" | "completed" | "cancelled", owner: unassignedPerson, startDate: row.startDate?.toISOString().slice(0, 10) ?? "", targetDate: row.targetDate?.toISOString().slice(0, 10) ?? "", progress: row.progressMode === "manual" ? row.manualProgress ?? 0 : row.computedProgress, projectIds: row.projects.map((project) => project.id) }));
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
      const filtered = (query ? visible.filter((issue) => `${issue.identifier} ${issue.title} ${issue.description}`.toLowerCase().includes(query)) : visible).filter((issue) => !input.filter || matchesFilter(issue as unknown as Record<string, unknown>, input.filter));
      const start = input.cursor ? Math.max(0, filtered.findIndex((issue) => issue.id === input.cursor) + 1) : 0;
      const page = filtered.slice(start, start + input.size);
      return { records: page, nextCursor: filtered.length > start + input.size ? page.at(-1)?.id ?? null : null };
    }
    const prisma = getPrisma();
    const repository = createWorkRepository(prisma);
    const where: Prisma.IssueWhereInput = input.filter ? compileIssueFilter(actor, input.filter) : { workspaceId: actor.workspaceId, archivedAt: null, ...visibleTeamWhere(actor) };
    if (input.query) where.OR = [{ identifier: { contains: input.query, mode: "insensitive" } }, { title: { contains: input.query, mode: "insensitive" } }, { searchText: { contains: input.query, mode: "insensitive" } }];
    const rows = await repository.listIssues({ where, take: input.size, cursor: input.cursor });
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

  async search(actor: TransitionActor, query: string) {
    if (!isPostgresMode()) {
      const normalized = query.toLowerCase();
      return (await demoVisibleIssues(actor)).filter((issue) => `${issue.identifier} ${issue.title} ${issue.description}`.toLowerCase().includes(normalized)).slice(0, 50).map((issue) => ({ type: "issue", id: issue.identifier, title: issue.title, highlight: issue.title }));
    }
    const prisma = getPrisma();
    const [issues, projects, initiatives] = await Promise.all([
      prisma.issue.findMany({ where: { workspaceId: actor.workspaceId, archivedAt: null, ...visibleTeamWhere(actor), OR: [{ identifier: { contains: query, mode: "insensitive" } }, { title: { contains: query, mode: "insensitive" } }, { searchText: { contains: query, mode: "insensitive" } }] }, select: { identifier: true, title: true }, take: 50 }),
      prisma.project.findMany({ where: { workspaceId: actor.workspaceId, archivedAt: null, ...visibleTeamWhere(actor), name: { contains: query, mode: "insensitive" } }, select: { id: true, name: true }, take: 50 }),
      prisma.initiative.findMany({ where: { workspaceId: actor.workspaceId, archivedAt: null, name: { contains: query, mode: "insensitive" } }, select: { id: true, name: true }, take: 50 }),
    ]);
    return [...issues.map((issue) => ({ type: "issue", id: issue.identifier, title: issue.title, highlight: issue.title })), ...projects.map((project) => ({ type: "project", id: project.id, title: project.name, highlight: project.name })), ...initiatives.map((initiative) => ({ type: "initiative", id: initiative.id, title: initiative.name, highlight: initiative.name }))].slice(0, 50);
  },

  async dashboard(actor: TransitionActor) {
    if (!isPostgresMode()) {
      const visible = await demoVisibleIssues(actor);
      const openByState = visible.reduce<Record<string, number>>((groups, issue) => ({ ...groups, [issue.stateId]: (groups[issue.stateId] ?? 0) + 1 }), {});
      const { projects, initiatives } = await getDemoState();
      return { openByState, blockedCount: visible.filter((issue) => issue.blockedReason).length, completedCount: visible.filter((issue) => issue.stateId === "dev-done").length, projects: projects.map(({ id, name, progress, health }) => ({ id, name, progress, health })), initiatives: initiatives.map(({ id, name, progress }) => ({ id, name, progress })), flow: { wip: 0, throughput: 0, previousThroughput: 0, daily: [], dataQuality: "unavailable" as const } };
    }
    const prisma = getPrisma();
    const where: Prisma.IssueWhereInput = { workspaceId: actor.workspaceId, archivedAt: null, ...visibleTeamWhere(actor) };
    const from = new Date(Date.now() - 30 * 86_400_000);
    const previousFrom = new Date(from.getTime() - 30 * 86_400_000);
    const teamRows = await prisma.team.findMany({ where: { workspaceId: actor.workspaceId, isArchived: false, ...visibleTeamWhere(actor) }, select: { id: true, workflowId: true } });
    const teamIds = teamRows.map((team) => team.id);
    const [groups, blockedCount, completedCount, projects, initiatives, currentWip, throughput, previousThroughput] = await Promise.all([
      prisma.issue.groupBy({ by: ["stateId"], where, _count: { _all: true } }),
      prisma.issue.count({ where: { ...where, blockedFromStateId: { not: null } } }),
      prisma.issue.count({ where: { ...where, state: { category: "completed" } } }),
      prisma.project.findMany({ where: { workspaceId: actor.workspaceId, archivedAt: null, ...visibleTeamWhere(actor) }, select: { id: true, name: true, computedProgress: true, manualProgress: true, health: true, progressMode: true } }),
      prisma.initiative.findMany({ where: { workspaceId: actor.workspaceId, archivedAt: null }, select: { id: true, name: true, computedProgress: true, manualProgress: true, progressMode: true } }),
      prisma.issue.count({ where: { ...where, committedAt: { not: null }, deliveredAt: null, state: { category: { not: "cancelled" } } } }),
      prisma.issueFlowRun.count({ where: { workspaceId: actor.workspaceId, teamId: { in: teamIds }, deliveredAt: { gte: from, lte: new Date() }, cancelledAt: null, dataQuality: "exact" } }),
      prisma.issueFlowRun.count({ where: { workspaceId: actor.workspaceId, teamId: { in: teamIds }, deliveredAt: { gte: previousFrom, lt: from }, cancelledAt: null, dataQuality: "exact" } }),
    ]);
    const dailyRows = await prisma.kanbanMetricDaily.findMany({ where: { workspaceId: actor.workspaceId, teamId: { in: teamIds }, reportingDate: { gte: from } }, select: { reportingDate: true, endOfDayWip: true, arrivals: true, commitments: true, deliveries: true, cancellations: true, blockedItems: true, accumulatedBlockedSeconds: true, dataQuality: true, lastObservedAt: true }, orderBy: [{ reportingDate: "asc" }, { lastObservedAt: "asc" }] });
    const daily = new Map<string, { date: string; wip: number; arrivals: number; commitments: number; deliveries: number; cancellations: number; blockedItems: number; blockedSeconds: number; lastObservedAt: number }>();
    for (const row of dailyRows) {
      const date = row.reportingDate.toISOString().slice(0, 10);
      const current = daily.get(date) ?? { date, wip: 0, arrivals: 0, commitments: 0, deliveries: 0, cancellations: 0, blockedItems: 0, blockedSeconds: 0, lastObservedAt: 0 };
      current.arrivals += row.arrivals; current.commitments += row.commitments; current.deliveries += row.deliveries; current.cancellations += row.cancellations; current.blockedItems = Math.max(current.blockedItems, row.blockedItems); current.blockedSeconds += row.accumulatedBlockedSeconds;
      if (row.lastObservedAt.getTime() >= current.lastObservedAt) { current.wip = row.endOfDayWip; current.lastObservedAt = row.lastObservedAt.getTime(); }
      daily.set(date, current);
    }
    const dataQuality = dailyRows.some((row) => row.dataQuality === "unavailable") ? "unavailable" as const : dailyRows.some((row) => row.dataQuality === "estimated") ? "estimated" as const : dailyRows.length ? "exact" as const : "unavailable" as const;
    return { openByState: Object.fromEntries(groups.map((group) => [group.stateId, group._count._all])), blockedCount, completedCount, projects: projects.map((project) => ({ id: project.id, name: project.name, progress: project.progressMode === "manual" ? project.manualProgress ?? 0 : project.computedProgress, health: project.health })), initiatives: initiatives.map((initiative) => ({ id: initiative.id, name: initiative.name, progress: initiative.progressMode === "manual" ? initiative.manualProgress ?? 0 : initiative.computedProgress })), flow: { wip: currentWip, throughput, previousThroughput, daily: [...daily.values()].map((metric) => ({ date: metric.date, wip: metric.wip, arrivals: metric.arrivals, commitments: metric.commitments, deliveries: metric.deliveries, cancellations: metric.cancellations, blockedItems: metric.blockedItems, blockedSeconds: metric.blockedSeconds })), dataQuality } };
  },

  async getProject(actor: TransitionActor, id: string) {
    if (!isPostgresMode()) { const { projects } = await getDemoState(); const project = projects.find((candidate) => candidate.id === id && (actor.role === "admin" || actor.teamIds.includes(candidate.teamId))); if (!project) throw Object.assign(new Error("Project was not found."), { code: "NOT_FOUND" }); return { ...project, issues: (await demoVisibleIssues(actor)).filter((issue) => issue.projectId === id) }; }
    const project = await getPrisma().project.findFirst({ where: { id, workspaceId: actor.workspaceId, archivedAt: null, ...visibleTeamWhere(actor) }, include: { issues: { where: { archivedAt: null }, include: issueInclude, orderBy: { updatedAt: "desc" } }, team: { select: { id: true, name: true, key: true } }, workflow: { select: { id: true, name: true } }, initiative: { select: { id: true, name: true } } } });
    if (!project) throw Object.assign(new Error("Project was not found."), { code: "NOT_FOUND" });
    const prisma = getPrisma(); const [milestones, risks, decisions, updates] = await Promise.all([prisma.projectMilestone.findMany({ where: { projectId: id, workspaceId: actor.workspaceId }, orderBy: { targetDate: "asc" } }), prisma.projectRisk.findMany({ where: { projectId: id, workspaceId: actor.workspaceId }, orderBy: { createdAt: "desc" } }), prisma.projectDecision.findMany({ where: { projectId: id, workspaceId: actor.workspaceId }, orderBy: { createdAt: "desc" } }), prisma.projectUpdate.findMany({ where: { projectId: id, workspaceId: actor.workspaceId }, orderBy: { createdAt: "desc" }, take: 20 })]);
    return { ...project, description: textFromJson(project.description), issues: project.issues.map(mapIssue), milestones, risks, decisions, updates };
  },

  async createProject(actor: TransitionActor, input: { teamId: string; workflowId: string; initiativeId?: string; name: string; description?: string; state?: string; health?: string; startDate?: string; targetDate?: string; progressMode?: "manual" | "automatic"; manualProgress?: number }, requestId: string, idempotencyKey?: string) {
    assertTeamAccess(actor, actor.workspaceId, input.teamId, "issue.write"); if (actor.role !== "admin" && effectiveTeamRole(actor, input.teamId) !== "manager") throw Object.assign(new Error("A team manager or workspace administrator is required."), { code: "FORBIDDEN" });
    if (!isPostgresMode()) { const { projects } = await getDemoState(); const project = { id: crypto.randomUUID(), name: input.name, summary: input.description ?? "", teamId: input.teamId, initiativeId: input.initiativeId, state: (input.state ?? "planned") as "planned" | "active" | "paused" | "completed" | "cancelled", health: (input.health ?? "on_track") as "on_track" | "at_risk" | "off_track", owner: unassignedPerson, startDate: input.startDate ?? "", targetDate: input.targetDate ?? "", progressMode: input.progressMode ?? "automatic" as const, progress: input.manualProgress ?? 0 }; projects.push(project); return project; }
    const prisma = getPrisma(); return prisma.$transaction(async (tx) => { const team = await tx.team.findFirst({ where: { id: input.teamId, workspaceId: actor.workspaceId, workflowId: input.workflowId, isArchived: false }, select: { id: true } }); if (!team) throw Object.assign(new Error("The team and workflow are not available."), { code: "FORBIDDEN" }); if (input.initiativeId) { const initiative = await tx.initiative.findFirst({ where: { id: input.initiativeId, workspaceId: actor.workspaceId, archivedAt: null }, select: { id: true } }); if (!initiative) throw Object.assign(new Error("The initiative is not available."), { code: "FORBIDDEN" }); } const payloadHash = createHash("sha256").update(JSON.stringify(input)).digest("hex"); if (idempotencyKey) { const replay = await findValidIdempotencyReplay(tx, { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: idempotencyKey }); if (replay) { if (replay.payloadHash !== payloadHash) throw Object.assign(new Error("The idempotency key was already used with a different request."), { code: "CONFLICT" }); return JSON.parse(JSON.stringify(replay.response)); } } const project = await tx.project.create({ data: { workspaceId: actor.workspaceId, teamId: input.teamId, workflowId: input.workflowId, initiativeId: input.initiativeId, name: input.name, description: { text: input.description ?? "" }, state: input.state ?? "planned", health: input.health ?? "on_track", startDate: input.startDate ? new Date(input.startDate) : undefined, targetDate: input.targetDate ? new Date(input.targetDate) : undefined, progressMode: input.progressMode ?? "automatic", manualProgress: input.manualProgress } }); await tx.activity.create({ data: { workspaceId: actor.workspaceId, actorId: actor.userId, eventType: "project.created", newValue: { projectId: project.id }, requestId } }); await tx.outboxEvent.create({ data: { workspaceId: actor.workspaceId, eventType: "project.created", aggregateType: "project", aggregateId: project.id, payload: { projectId: project.id }, deduplicationKey: `project-created:${project.id}` } }); if (idempotencyKey) await tx.idempotencyKey.create({ data: { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: idempotencyKey, payloadHash, response: JSON.parse(JSON.stringify(project)) as Prisma.InputJsonValue, expiresAt: idempotencyRetentionUntil() } }); return project; });
  },

  async updateProject(actor: TransitionActor, id: string, version: number, patch: { name?: string; description?: string; state?: string; health?: string; targetDate?: string | null; manualProgress?: number | null; archived?: boolean }, requestId: string, idempotencyKey?: string) {
    if (!isPostgresMode()) { const { projects } = await getDemoState(); const project = projects.find((candidate) => candidate.id === id); if (!project) throw Object.assign(new Error("Project was not found."), { code: "NOT_FOUND" }); if (patch.name) project.name = patch.name; if (patch.description !== undefined) project.summary = patch.description; if (patch.state) project.state = patch.state as typeof project.state; if (patch.health) project.health = patch.health as typeof project.health; if (patch.manualProgress !== undefined) project.progress = patch.manualProgress ?? project.progress; return project; }
    const prisma = getPrisma(); return prisma.$transaction(async (tx) => { const current = await tx.project.findFirst({ where: { id, workspaceId: actor.workspaceId, ...visibleTeamWhere(actor) } }); if (!current) throw Object.assign(new Error("Project was not found."), { code: "NOT_FOUND" }); assertTeamAccess(actor, actor.workspaceId, current.teamId, "issue.write"); if (actor.role !== "admin" && effectiveTeamRole(actor, current.teamId) !== "manager") throw Object.assign(new Error("A team manager or workspace administrator is required."), { code: "FORBIDDEN" }); const payloadHash = createHash("sha256").update(JSON.stringify({ id, version, patch })).digest("hex"); if (idempotencyKey) { const replay = await findValidIdempotencyReplay(tx, { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: idempotencyKey }); if (replay) { if (replay.payloadHash !== payloadHash) throw Object.assign(new Error("The idempotency key was already used with a different request."), { code: "CONFLICT" }); return JSON.parse(JSON.stringify(replay.response)); } } if (current.version !== version) throw Object.assign(new Error("The project changed after this request was prepared."), { code: "CONFLICT", details: { expectedVersion: version, currentVersion: current.version } }); const updated = await tx.project.update({ where: { id }, data: { name: patch.name, description: patch.description === undefined ? undefined : { text: patch.description }, state: patch.state, health: patch.health, targetDate: patch.targetDate === undefined ? undefined : patch.targetDate ? new Date(patch.targetDate) : null, manualProgress: patch.manualProgress, archivedAt: patch.archived ? new Date() : undefined, version: { increment: 1 } } }); await tx.activity.create({ data: { workspaceId: actor.workspaceId, actorId: actor.userId, eventType: "project.updated", newValue: { projectId: id, fields: Object.keys(patch) }, requestId } }); await tx.outboxEvent.create({ data: { workspaceId: actor.workspaceId, eventType: "project.updated", aggregateType: "project", aggregateId: id, payload: { projectId: id, fields: Object.keys(patch) }, deduplicationKey: `project-updated:${requestId}` } }); if (idempotencyKey) await tx.idempotencyKey.create({ data: { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: idempotencyKey, payloadHash, response: JSON.parse(JSON.stringify(updated)) as Prisma.InputJsonValue, expiresAt: idempotencyRetentionUntil() } }); return updated; });
  },

  async getInitiative(actor: TransitionActor, id: string) {
    if (!isPostgresMode()) { const { initiatives, projects } = await getDemoState(); const initiative = initiatives.find((candidate) => candidate.id === id); if (!initiative) throw Object.assign(new Error("Initiative was not found."), { code: "NOT_FOUND" }); return { ...initiative, projects: projects.filter((project) => project.initiativeId === id) }; }
    const initiative = await getPrisma().initiative.findFirst({
      where: { id, workspaceId: actor.workspaceId, archivedAt: null },
      include: {
        projects: {
          where: { archivedAt: null, ...visibleTeamWhere(actor) },
          include: {
            issues: { where: { archivedAt: null }, include: issueInclude, orderBy: { updatedAt: "desc" } },
            team: { select: { id: true, name: true, key: true } },
          },
        },
      },
    });
    if (!initiative) throw Object.assign(new Error("Initiative was not found."), { code: "NOT_FOUND" });
    return { ...initiative, description: textFromJson(initiative.description), projects: initiative.projects.map((project) => ({ ...project, description: textFromJson(project.description), issues: project.issues.map(mapIssue) })) };
  },

  async createInitiative(actor: TransitionActor, input: { name: string; description?: string; state?: string; startDate?: string; targetDate?: string; progressMode?: "manual" | "automatic"; manualProgress?: number }, requestId: string, idempotencyKey?: string) {
    if (actor.role !== "admin" && actor.role !== "manager") throw Object.assign(new Error("A manager or workspace administrator is required."), { code: "FORBIDDEN" }); if (!isPostgresMode()) { const { initiatives } = await getDemoState(); const initiative = { id: crypto.randomUUID(), name: input.name, summary: input.description ?? "", state: (input.state ?? "planned") as "planned" | "active" | "completed" | "cancelled", owner: unassignedPerson, startDate: input.startDate ?? "", targetDate: input.targetDate ?? "", progress: input.manualProgress ?? 0, projectIds: [] }; initiatives.push(initiative); return initiative; } const prisma = getPrisma(); return prisma.$transaction(async (tx) => { const payloadHash = createHash("sha256").update(JSON.stringify(input)).digest("hex"); if (idempotencyKey) { const replay = await findValidIdempotencyReplay(tx, { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: idempotencyKey }); if (replay) { if (replay.payloadHash !== payloadHash) throw Object.assign(new Error("The idempotency key was already used with a different request."), { code: "CONFLICT" }); return JSON.parse(JSON.stringify(replay.response)); } } const initiative = await tx.initiative.create({ data: { workspaceId: actor.workspaceId, name: input.name, description: { text: input.description ?? "" }, state: input.state ?? "planned", startDate: input.startDate ? new Date(input.startDate) : undefined, targetDate: input.targetDate ? new Date(input.targetDate) : undefined, progressMode: input.progressMode ?? "automatic", manualProgress: input.manualProgress } }); await tx.activity.create({ data: { workspaceId: actor.workspaceId, actorId: actor.userId, eventType: "initiative.created", newValue: { initiativeId: initiative.id }, requestId } }); await tx.outboxEvent.create({ data: { workspaceId: actor.workspaceId, eventType: "initiative.created", aggregateType: "initiative", aggregateId: initiative.id, payload: { initiativeId: initiative.id }, deduplicationKey: `initiative-created:${initiative.id}` } }); if (idempotencyKey) await tx.idempotencyKey.create({ data: { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: idempotencyKey, payloadHash, response: JSON.parse(JSON.stringify(initiative)) as Prisma.InputJsonValue, expiresAt: idempotencyRetentionUntil() } }); return initiative; });
  },

  async updateInitiative(actor: TransitionActor, id: string, version: number, patch: { name?: string; description?: string; state?: string; targetDate?: string | null; manualProgress?: number | null; archived?: boolean }, requestId: string, idempotencyKey?: string) {
    if (actor.role !== "admin" && actor.role !== "manager") throw Object.assign(new Error("A manager or workspace administrator is required."), { code: "FORBIDDEN" }); if (!isPostgresMode()) { const { initiatives } = await getDemoState(); const initiative = initiatives.find((candidate) => candidate.id === id); if (!initiative) throw Object.assign(new Error("Initiative was not found."), { code: "NOT_FOUND" }); if (patch.name) initiative.name = patch.name; if (patch.description !== undefined) initiative.summary = patch.description; if (patch.state) initiative.state = patch.state as typeof initiative.state; if (patch.manualProgress !== undefined) initiative.progress = patch.manualProgress ?? initiative.progress; return initiative; } const prisma = getPrisma(); return prisma.$transaction(async (tx) => { const current = await tx.initiative.findFirst({ where: { id, workspaceId: actor.workspaceId, archivedAt: null } }); if (!current) throw Object.assign(new Error("Initiative was not found."), { code: "NOT_FOUND" }); const payloadHash = createHash("sha256").update(JSON.stringify({ id, version, patch })).digest("hex"); if (idempotencyKey) { const replay = await findValidIdempotencyReplay(tx, { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: idempotencyKey }); if (replay) { if (replay.payloadHash !== payloadHash) throw Object.assign(new Error("The idempotency key was already used with a different request."), { code: "CONFLICT" }); return JSON.parse(JSON.stringify(replay.response)); } } if (current.version !== version) throw Object.assign(new Error("The initiative changed after this request was prepared."), { code: "CONFLICT", details: { expectedVersion: version, currentVersion: current.version } }); const updated = await tx.initiative.update({ where: { id }, data: { name: patch.name, description: patch.description === undefined ? undefined : { text: patch.description }, state: patch.state, targetDate: patch.targetDate === undefined ? undefined : patch.targetDate ? new Date(patch.targetDate) : null, manualProgress: patch.manualProgress, archivedAt: patch.archived ? new Date() : undefined, version: { increment: 1 } } }); await tx.activity.create({ data: { workspaceId: actor.workspaceId, actorId: actor.userId, eventType: "initiative.updated", newValue: { initiativeId: id, fields: Object.keys(patch) }, requestId } }); await tx.outboxEvent.create({ data: { workspaceId: actor.workspaceId, eventType: "initiative.updated", aggregateType: "initiative", aggregateId: id, payload: { initiativeId: id, fields: Object.keys(patch) }, deduplicationKey: `initiative-updated:${requestId}` } }); if (idempotencyKey) await tx.idempotencyKey.create({ data: { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: idempotencyKey, payloadHash, response: JSON.parse(JSON.stringify(updated)) as Prisma.InputJsonValue, expiresAt: idempotencyRetentionUntil() } }); return updated; });
  },

  async createProjectUpdate(actor: TransitionActor, projectId: string, input: { health: "on_track" | "at_risk" | "off_track"; changeSummary: string; confidence: number; sourceSnapshot: Record<string, unknown>; decisionsNeeded?: string[]; ownerIds?: string[]; followUpAt?: string }, requestId: string, idempotencyKey?: string) {
    if (!isPostgresMode()) return { id: crypto.randomUUID(), projectId, ...input, createdBy: actor.userId, createdAt: new Date().toISOString() };
    const prisma = getPrisma(); return prisma.$transaction(async (tx) => { const project = await tx.project.findFirst({ where: { id: projectId, workspaceId: actor.workspaceId, archivedAt: null, ...visibleTeamWhere(actor) }, select: { id: true, teamId: true } }); if (!project) throw Object.assign(new Error("Project was not found."), { code: "NOT_FOUND" }); assertTeamAccess(actor, actor.workspaceId, project.teamId, "issue.write"); if (actor.role !== "admin" && effectiveTeamRole(actor, project.teamId) !== "manager") throw Object.assign(new Error("A team manager or workspace administrator is required."), { code: "FORBIDDEN" }); const payloadHash = createHash("sha256").update(JSON.stringify({ projectId, input })).digest("hex"); if (idempotencyKey) { const replay = await findValidIdempotencyReplay(tx, { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: idempotencyKey }); if (replay) { if (replay.payloadHash !== payloadHash) throw Object.assign(new Error("The idempotency key was already used with a different request."), { code: "CONFLICT" }); return JSON.parse(JSON.stringify(replay.response)); } } const update = await tx.projectUpdate.create({ data: { workspaceId: actor.workspaceId, projectId, sourceSnapshot: input.sourceSnapshot as Prisma.InputJsonValue, health: input.health, changeSummary: input.changeSummary, confidence: input.confidence, decisionsNeeded: (input.decisionsNeeded ?? []) as Prisma.InputJsonValue, ownerIds: (input.ownerIds ?? []) as Prisma.InputJsonValue, followUpAt: input.followUpAt ? new Date(input.followUpAt) : undefined, createdBy: actor.userId } }); await tx.activity.create({ data: { workspaceId: actor.workspaceId, actorId: actor.userId, eventType: "project.update.created", newValue: { projectId, updateId: update.id }, requestId } }); await tx.outboxEvent.create({ data: { workspaceId: actor.workspaceId, eventType: "project.update.created", aggregateType: "project_update", aggregateId: update.id, payload: { projectId, updateId: update.id }, deduplicationKey: `project-update-created:${update.id}` } }); if (idempotencyKey) await tx.idempotencyKey.create({ data: { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: idempotencyKey, payloadHash, response: JSON.parse(JSON.stringify(update)) as Prisma.InputJsonValue, expiresAt: idempotencyRetentionUntil() } }); return update; });
  },
};
