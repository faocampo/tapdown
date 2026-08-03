import { Prisma } from "@/generated/prisma/client";
import { getPrisma } from "@/lib/db";
import type { TransitionActor } from "@/modules/kanban/domain/types";

export type ActionUndoSpec = {
  compensationAction: string;
  input: unknown;
  expiresInSeconds?: number;
};

export type ActionUndoRecord = {
  id: string;
  workspaceId: string;
  actorId: string;
  actionId: string;
  commandKey: string;
  resourceId?: string;
  resourceTeamId?: string;
  compensationAction: string;
  compensationInput: unknown;
  status: "pending" | "processing" | "consumed" | "expired";
  expiresAt: Date;
};

const demoUndo = new Map<string, ActionUndoRecord>();
const isPostgresMode = () => process.env.KANBAN_PERSISTENCE_MODE === "postgres";

function undoError(message: string, code = "CONFLICT") {
  return Object.assign(new Error(message), { code });
}

export async function createActionUndo(actor: TransitionActor, actionId: string, commandKey: string, resource: { id?: string; teamId?: string }, spec: ActionUndoSpec) {
  const id = crypto.randomUUID();
  const expiresAt = new Date(Date.now() + Math.max(30, spec.expiresInSeconds ?? 600) * 1_000);
  if (isPostgresMode()) {
    const row = await getPrisma().actionUndo.upsert({ where: { workspaceId_actorId_commandKey: { workspaceId: actor.workspaceId, actorId: actor.userId, commandKey } }, update: {}, create: { id, workspaceId: actor.workspaceId, actorId: actor.userId, actionId, commandKey, resourceId: resource.id, resourceTeamId: resource.teamId, compensationAction: spec.compensationAction, compensationInput: JSON.parse(JSON.stringify(spec.input)) as Prisma.InputJsonValue, expiresAt } });
    return row.id;
  } else {
    const existing = [...demoUndo.values()].find((row) => row.workspaceId === actor.workspaceId && row.actorId === actor.userId && row.commandKey === commandKey);
    if (existing) return existing.id;
    demoUndo.set(id, { id, workspaceId: actor.workspaceId, actorId: actor.userId, actionId, commandKey, resourceId: resource.id, resourceTeamId: resource.teamId, compensationAction: spec.compensationAction, compensationInput: spec.input, status: "pending", expiresAt });
  }
  return id;
}

export async function claimActionUndo(id: string, actor: TransitionActor): Promise<ActionUndoRecord> {
  const now = new Date();
  if (isPostgresMode()) {
    const prisma = getPrisma();
    const claimed = await prisma.actionUndo.updateMany({ where: { id, workspaceId: actor.workspaceId, actorId: actor.userId, status: "pending", expiresAt: { gt: now } }, data: { status: "processing" } });
    const row = await prisma.actionUndo.findFirst({ where: { id, workspaceId: actor.workspaceId, actorId: actor.userId } });
    if (!claimed.count || !row) {
      if (row?.status === "pending" && row.expiresAt <= now) await prisma.actionUndo.update({ where: { id }, data: { status: "expired" } });
      throw undoError("The undo command is unavailable, expired, or already used.");
    }
    return { id: row.id, workspaceId: row.workspaceId, actorId: row.actorId, actionId: row.actionId, commandKey: row.commandKey, resourceId: row.resourceId ?? undefined, resourceTeamId: row.resourceTeamId ?? undefined, compensationAction: row.compensationAction, compensationInput: row.compensationInput, status: row.status, expiresAt: row.expiresAt };
  }
  const row = demoUndo.get(id);
  if (!row || row.workspaceId !== actor.workspaceId || row.actorId !== actor.userId || row.status !== "pending" || row.expiresAt <= now) {
    if (row && row.expiresAt <= now) row.status = "expired";
    throw undoError("The undo command is unavailable, expired, or already used.");
  }
  row.status = "processing";
  return row;
}

export async function completeActionUndo(id: string, actor: TransitionActor) {
  if (isPostgresMode()) {
    await getPrisma().actionUndo.updateMany({ where: { id, workspaceId: actor.workspaceId, actorId: actor.userId, status: "processing" }, data: { status: "consumed", consumedAt: new Date() } });
  } else {
    const row = demoUndo.get(id);
    if (row && row.workspaceId === actor.workspaceId && row.actorId === actor.userId) row.status = "consumed";
  }
}

export async function releaseActionUndo(id: string, actor: TransitionActor) {
  if (isPostgresMode()) {
    await getPrisma().actionUndo.updateMany({ where: { id, workspaceId: actor.workspaceId, actorId: actor.userId, status: "processing" }, data: { status: "pending" } });
  } else {
    const row = demoUndo.get(id);
    if (row && row.workspaceId === actor.workspaceId && row.actorId === actor.userId) row.status = "pending";
  }
}

export function resetActionUndoForTests() { demoUndo.clear(); }
