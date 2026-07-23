import { createHash } from "node:crypto";
import { Prisma } from "@/generated/prisma/client";
import { getPrisma } from "@/lib/db";
import { assertTeamAccess, effectiveTeamRole } from "@/lib/auth/authorization";
import type { TransitionActor } from "@/modules/kanban/domain/types";
import { compareFilterRecords, filterAstSchema, matchesFilter, type FilterAst } from "./filter";
import { compileIssueFilter, compileIssueOrder } from "./query-compiler";
import { findValidIdempotencyReplay, idempotencyRetentionUntil } from "@/lib/idempotency";
import { savedViewScopeSchema, type SavedViewScope, type SavedViewScopeIssue } from "./view-schemas";

type ViewInput = { name: string; entityType: FilterAst["entity"]; definition: FilterAst; visibility?: "private" | "team" | "workspace"; teamId?: string | null; context?: string | null; isFavorite?: boolean };
type ViewRecord = ViewInput & { id: string; ownerId: string; workspaceId: string; version: number; createdAt: Date | string; updatedAt: Date | string };
export type { SavedViewScope } from "./view-schemas";

const isPostgresMode = () => process.env.KANBAN_PERSISTENCE_MODE === "postgres";
const demoViews: Array<ViewInput & { id: string; ownerId: string; workspaceId: string; version: number; createdAt: string; updatedAt: string }> = [];

function normalize(input: ViewInput, actor: TransitionActor) {
  const teamId = input.teamId ?? input.definition.scope.teamId ?? null;
  const definition = filterAstSchema.parse({ ...input.definition, scope: { ...input.definition.scope, workspaceId: actor.workspaceId, ...(teamId ? { teamId } : {}) } });
  if (input.entityType !== definition.entity) throw Object.assign(new Error("Saved-view entity type must match its filter definition."), { code: "VALIDATION_FAILED" });
  if (input.visibility === "team" && !teamId) throw Object.assign(new Error("Team views require a team scope."), { code: "VALIDATION_FAILED" });
  return { name: input.name.trim(), entityType: input.entityType, definition, visibility: input.visibility ?? "private", teamId, context: input.context, isFavorite: input.isFavorite ?? false };
}

function authorizePublication(actor: TransitionActor, value: ReturnType<typeof normalize>) {
  if (value.teamId) assertTeamAccess(actor, actor.workspaceId, value.teamId, "team.read");
  if (value.visibility === "team" && actor.role !== "admin" && effectiveTeamRole(actor, value.teamId!) !== "manager") {
    throw Object.assign(new Error("A team manager or workspace administrator is required to publish a team view."), { code: "FORBIDDEN" });
  }
  if (value.visibility === "workspace" && actor.role !== "admin") {
    throw Object.assign(new Error("A workspace administrator is required to publish a workspace view."), { code: "FORBIDDEN" });
  }
}

function readable(view: Pick<ViewRecord, "workspaceId" | "ownerId" | "visibility" | "teamId">, actor: TransitionActor) {
  return view.workspaceId === actor.workspaceId
    && (view.ownerId === actor.userId || view.visibility === "workspace" || (view.visibility === "team" && Boolean(view.teamId && actor.teamIds.includes(view.teamId))));
}

function assertReadable(view: ViewRecord | null | undefined, actor: TransitionActor): asserts view is ViewRecord {
  if (!view || !readable(view, actor)) throw Object.assign(new Error("Saved view was not found."), { code: "NOT_FOUND" });
}

function canonicalIssue(issue: {
  id: string; identifier: string; title: string; teamId: string; projectId?: string | null; stateId: string;
  priority: unknown; classOfService?: unknown; version?: number; createdAt: Date | string; updatedAt: Date | string;
}): SavedViewScopeIssue {
  return {
    id: issue.id,
    identifier: issue.identifier,
    title: issue.title,
    teamId: issue.teamId,
    projectId: issue.projectId ?? null,
    stateId: issue.stateId,
    priority: String(issue.priority),
    classOfService: issue.classOfService === undefined ? undefined : String(issue.classOfService),
    version: issue.version ?? 1,
    createdAt: new Date(issue.createdAt).toISOString(),
    updatedAt: new Date(issue.updatedAt).toISOString(),
  };
}

function buildScope(view: ViewRecord, items: SavedViewScopeIssue[]): SavedViewScope {
  const definition = filterAstSchema.parse(view.definition);
  const canonicalItems = items.map(canonicalIssue);
  const datasetVersion = createHash("sha256").update(JSON.stringify({
    viewId: view.id,
    viewVersion: view.version,
    filterHash: filterHash(definition),
    records: canonicalItems.map(({ id, version, updatedAt }) => ({ id, version, updatedAt })),
  })).digest("hex");
  return savedViewScopeSchema.parse({
    view: {
      id: view.id,
      name: view.name,
      version: view.version,
      visibility: view.visibility ?? "private",
      teamId: view.teamId ?? null,
      definition,
    },
    issueIds: canonicalItems.map(({ id }) => id),
    items: canonicalItems,
    total: canonicalItems.length,
    filterHash: filterHash(definition),
    datasetVersion,
    generatedAt: new Date().toISOString(),
  });
}

export async function listViews(actor: TransitionActor, entityType?: FilterAst["entity"], teamId?: string) {
  if (!isPostgresMode()) return demoViews.filter((view) => view.workspaceId === actor.workspaceId && (!entityType || view.entityType === entityType) && (!teamId || view.teamId === teamId) && (view.visibility === "workspace" || view.ownerId === actor.userId || (view.visibility === "team" && actor.teamIds.includes(view.teamId ?? ""))));
  const rows = await getPrisma().savedView.findMany({ where: { workspaceId: actor.workspaceId, entityType, teamId: teamId ?? undefined, OR: [{ ownerId: actor.userId }, { visibility: "workspace" }, { visibility: "team", teamId: { in: actor.teamIds } }] }, orderBy: [{ isFavorite: "desc" }, { updatedAt: "desc" }] });
  return rows;
}

export async function getView(actor: TransitionActor, id: string): Promise<ViewRecord> {
  if (!isPostgresMode()) {
    const view = demoViews.find((candidate) => candidate.id === id);
    assertReadable(view, actor);
    return view;
  }
  const view = await getPrisma().savedView.findFirst({ where: { id, workspaceId: actor.workspaceId } });
  if (!view) throw Object.assign(new Error("Saved view was not found."), { code: "NOT_FOUND" });
  assertReadable(view as ViewRecord, actor);
  return { ...view, entityType: view.entityType as FilterAst["entity"], definition: filterAstSchema.parse(view.definition) } as ViewRecord;
}

export async function queryIssueViewScope(actor: TransitionActor, id: string): Promise<SavedViewScope> {
  const view = await getView(actor, id);
  const definition = filterAstSchema.parse(view.definition);
  if (view.entityType !== "issue" || definition.entity !== "issue") throw Object.assign(new Error("The selected saved view is not an issue view."), { code: "VALIDATION_FAILED" });
  compileIssueFilter(actor, definition);
  if (!isPostgresMode()) {
    const { issues } = await import("./demo-runtime").then(({ demoState }) => demoState);
    const items = issues
      .filter((issue) => (actor.role === "admin" || actor.teamIds.includes(issue.teamId)) && matchesFilter(issue as unknown as Record<string, unknown>, definition))
      .sort((left, right) => compareFilterRecords(left as unknown as Record<string, unknown>, right as unknown as Record<string, unknown>, definition))
      .map(canonicalIssue);
    return buildScope(view, items);
  }
  const items = await getPrisma().issue.findMany({
    where: compileIssueFilter(actor, definition),
    orderBy: compileIssueOrder(definition),
    select: {
      id: true,
      identifier: true,
      title: true,
      teamId: true,
      projectId: true,
      stateId: true,
      priority: true,
      classOfService: true,
      version: true,
      createdAt: true,
      updatedAt: true,
    },
  });
  return buildScope(view, items.map(canonicalIssue));
}

export async function createView(actor: TransitionActor, input: ViewInput, requestId: string, idempotencyKey?: string) {
  const value = normalize(input, actor);
  authorizePublication(actor, value);
  if (!isPostgresMode()) { const now = new Date().toISOString(); const view = { ...value, id: crypto.randomUUID(), ownerId: actor.userId, workspaceId: actor.workspaceId, version: 1, createdAt: now, updatedAt: now }; demoViews.push(view); return view; }
  const prisma = getPrisma();
  return prisma.$transaction(async (tx) => {
    const payloadHash = createHash("sha256").update(JSON.stringify(value)).digest("hex");
    if (idempotencyKey) { const replay = await findValidIdempotencyReplay(tx, { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: idempotencyKey }); if (replay) { if (replay.payloadHash !== payloadHash) throw Object.assign(new Error("The idempotency key was already used with a different request."), { code: "CONFLICT" }); return JSON.parse(JSON.stringify(replay.response)); } }
    const created = await tx.savedView.create({ data: { ...value, ownerId: actor.userId, workspaceId: actor.workspaceId, definition: value.definition as Prisma.InputJsonValue } });
    await tx.activity.create({ data: { workspaceId: actor.workspaceId, actorId: actor.userId, eventType: "saved_view.created", newValue: { viewId: created.id }, requestId } });
    await tx.outboxEvent.create({ data: { workspaceId: actor.workspaceId, eventType: "saved_view.created", aggregateType: "saved_view", aggregateId: created.id, payload: { viewId: created.id }, deduplicationKey: `saved-view-created:${created.id}` } });
    if (idempotencyKey) await tx.idempotencyKey.create({ data: { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: idempotencyKey, payloadHash, response: JSON.parse(JSON.stringify(created)) as Prisma.InputJsonValue, expiresAt: idempotencyRetentionUntil() } });
    return created;
  });
}

export async function updateView(actor: TransitionActor, id: string, version: number, input: Partial<ViewInput>, requestId: string, idempotencyKey?: string) {
  if (!isPostgresMode()) { const view = demoViews.find((candidate) => candidate.id === id && candidate.workspaceId === actor.workspaceId); if (!view) throw Object.assign(new Error("Saved view was not found."), { code: "NOT_FOUND" }); if (view.ownerId !== actor.userId) throw Object.assign(new Error("Only the owner can edit this view."), { code: "FORBIDDEN" }); if (view.version !== version) throw Object.assign(new Error("Saved view changed."), { code: "CONFLICT" }); Object.assign(view, input, { version: view.version + 1, updatedAt: new Date().toISOString() }); return view; }
  const prisma = getPrisma();
  return prisma.$transaction(async (tx) => {
    const existing = await tx.savedView.findFirst({ where: { id, workspaceId: actor.workspaceId } });
    if (!existing) throw Object.assign(new Error("Saved view was not found."), { code: "NOT_FOUND" });
    if (existing.ownerId !== actor.userId && actor.role !== "admin") throw Object.assign(new Error("Only the owner or administrator can edit this view."), { code: "FORBIDDEN" });
    const next = normalize({ name: input.name ?? existing.name, entityType: (input.entityType ?? existing.entityType) as FilterAst["entity"], definition: (input.definition ?? existing.definition) as FilterAst, visibility: input.visibility ?? existing.visibility, teamId: input.teamId ?? existing.teamId ?? undefined, context: input.context ?? existing.context ?? undefined, isFavorite: input.isFavorite ?? existing.isFavorite }, actor);
    authorizePublication(actor, next);
    const payloadHash = createHash("sha256").update(JSON.stringify({ id, version, next })).digest("hex");
    if (idempotencyKey) { const replay = await findValidIdempotencyReplay(tx, { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: idempotencyKey }); if (replay) { if (replay.payloadHash !== payloadHash) throw Object.assign(new Error("The idempotency key was already used with a different request."), { code: "CONFLICT" }); return JSON.parse(JSON.stringify(replay.response)); } }
    if (existing.version !== version) throw Object.assign(new Error("Saved view changed."), { code: "CONFLICT" });
    const updated = await tx.savedView.update({ where: { id }, data: { ...next, definition: next.definition as Prisma.InputJsonValue, version: { increment: 1 } } });
    await tx.activity.create({ data: { workspaceId: actor.workspaceId, actorId: actor.userId, eventType: "saved_view.updated", newValue: { viewId: id, version: updated.version }, requestId } });
    await tx.outboxEvent.create({ data: { workspaceId: actor.workspaceId, eventType: "saved_view.updated", aggregateType: "saved_view", aggregateId: id, payload: { viewId: id, version: updated.version }, deduplicationKey: `saved-view-updated:${requestId}` } });
    if (idempotencyKey) await tx.idempotencyKey.create({ data: { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: idempotencyKey, payloadHash, response: JSON.parse(JSON.stringify(updated)) as Prisma.InputJsonValue, expiresAt: idempotencyRetentionUntil() } });
    return updated;
  });
}

export function filterHash(ast: FilterAst) { return createHash("sha256").update(JSON.stringify(filterAstSchema.parse(ast))).digest("hex"); }
