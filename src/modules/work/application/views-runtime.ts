import { createHash } from "node:crypto";
import { Prisma } from "@/generated/prisma/client";
import { getPrisma } from "@/lib/db";
import { assertTeamAccess } from "@/lib/auth/authorization";
import type { TransitionActor } from "@/modules/kanban/domain/types";
import { filterAstSchema, type FilterAst } from "./filter";

type ViewInput = { name: string; entityType: FilterAst["entity"]; definition: FilterAst; visibility?: "private" | "team" | "workspace"; teamId?: string | null; context?: string | null; isFavorite?: boolean };

const isPostgresMode = () => process.env.KANBAN_PERSISTENCE_MODE === "postgres";
const demoViews: Array<ViewInput & { id: string; ownerId: string; workspaceId: string; version: number; createdAt: string; updatedAt: string }> = [];

function normalize(input: ViewInput, actor: TransitionActor) {
  const definition = filterAstSchema.parse({ ...input.definition, scope: { ...input.definition.scope, workspaceId: actor.workspaceId } });
  if (input.visibility === "team" && !input.teamId) Object.assign(input, { visibility: "private" });
  return { name: input.name.trim(), entityType: input.entityType, definition, visibility: input.visibility ?? "private", teamId: input.teamId, context: input.context, isFavorite: input.isFavorite ?? false };
}

export async function listViews(actor: TransitionActor, entityType?: FilterAst["entity"], teamId?: string) {
  if (!isPostgresMode()) return demoViews.filter((view) => view.workspaceId === actor.workspaceId && (!entityType || view.entityType === entityType) && (!teamId || view.teamId === teamId) && (view.visibility === "workspace" || view.ownerId === actor.userId || (view.visibility === "team" && actor.teamIds.includes(view.teamId ?? ""))));
  const rows = await getPrisma().savedView.findMany({ where: { workspaceId: actor.workspaceId, entityType, teamId: teamId ?? undefined, OR: [{ ownerId: actor.userId }, { visibility: "workspace" }, { visibility: "team", teamId: { in: actor.teamIds } }] }, orderBy: [{ isFavorite: "desc" }, { updatedAt: "desc" }] });
  return rows;
}

export async function createView(actor: TransitionActor, input: ViewInput, requestId: string, idempotencyKey?: string) {
  const value = normalize(input, actor);
  if (value.teamId) assertTeamAccess(actor, actor.workspaceId, value.teamId, "team.read");
  if (value.visibility === "workspace" && actor.role !== "admin" && !value.teamId) { const error = new Error("Workspace views require a team scope or administrator."); Object.assign(error, { code: "FORBIDDEN" }); throw error; }
  if (!isPostgresMode()) { const now = new Date().toISOString(); const view = { ...value, id: crypto.randomUUID(), ownerId: actor.userId, workspaceId: actor.workspaceId, version: 1, createdAt: now, updatedAt: now }; demoViews.push(view); return view; }
  const prisma = getPrisma();
  return prisma.$transaction(async (tx) => {
    const payloadHash = createHash("sha256").update(JSON.stringify(value)).digest("hex");
    if (idempotencyKey) { const replay = await tx.idempotencyKey.findUnique({ where: { workspaceId_actorId_keyHash: { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: idempotencyKey } } }); if (replay) { if (replay.payloadHash !== payloadHash) throw Object.assign(new Error("The idempotency key was already used with a different request."), { code: "CONFLICT" }); return JSON.parse(JSON.stringify(replay.response)); } }
    const created = await tx.savedView.create({ data: { ...value, ownerId: actor.userId, workspaceId: actor.workspaceId, definition: value.definition as Prisma.InputJsonValue } });
    await tx.activity.create({ data: { workspaceId: actor.workspaceId, actorId: actor.userId, eventType: "saved_view.created", newValue: { viewId: created.id }, requestId } });
    await tx.outboxEvent.create({ data: { workspaceId: actor.workspaceId, eventType: "saved_view.created", aggregateType: "saved_view", aggregateId: created.id, payload: { viewId: created.id }, deduplicationKey: `saved-view-created:${created.id}` } });
    if (idempotencyKey) await tx.idempotencyKey.create({ data: { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: idempotencyKey, payloadHash, response: JSON.parse(JSON.stringify(created)) as Prisma.InputJsonValue, expiresAt: new Date(Date.now() + 86_400_000) } });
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
    const payloadHash = createHash("sha256").update(JSON.stringify({ id, version, next })).digest("hex");
    if (idempotencyKey) { const replay = await tx.idempotencyKey.findUnique({ where: { workspaceId_actorId_keyHash: { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: idempotencyKey } } }); if (replay) { if (replay.payloadHash !== payloadHash) throw Object.assign(new Error("The idempotency key was already used with a different request."), { code: "CONFLICT" }); return JSON.parse(JSON.stringify(replay.response)); } }
    if (existing.version !== version) throw Object.assign(new Error("Saved view changed."), { code: "CONFLICT" });
    const updated = await tx.savedView.update({ where: { id }, data: { ...next, definition: next.definition as Prisma.InputJsonValue, version: { increment: 1 } } });
    await tx.activity.create({ data: { workspaceId: actor.workspaceId, actorId: actor.userId, eventType: "saved_view.updated", newValue: { viewId: id, version: updated.version }, requestId } });
    await tx.outboxEvent.create({ data: { workspaceId: actor.workspaceId, eventType: "saved_view.updated", aggregateType: "saved_view", aggregateId: id, payload: { viewId: id, version: updated.version }, deduplicationKey: `saved-view-updated:${requestId}` } });
    if (idempotencyKey) await tx.idempotencyKey.create({ data: { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: idempotencyKey, payloadHash, response: JSON.parse(JSON.stringify(updated)) as Prisma.InputJsonValue, expiresAt: new Date(Date.now() + 86_400_000) } });
    return updated;
  });
}

export function filterHash(ast: FilterAst) { return createHash("sha256").update(JSON.stringify(filterAstSchema.parse(ast))).digest("hex"); }
