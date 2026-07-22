import { z } from "zod";
import type { TransitionActor } from "@/modules/kanban/domain/types";

export type ActionContext = {
  actor: TransitionActor;
  resource: { workspaceId: string; teamId?: string; id?: string };
  requestId: string;
  idempotencyKey?: string;
};

export type ActionAvailability = { available: true } | { available: false; reason: string };

export type ActionDefinition<TInput extends z.ZodTypeAny = z.ZodTypeAny, TResult = unknown> = {
  id: string;
  label: string;
  category: "issue" | "project" | "initiative" | "view" | "kanban" | "demand" | "agent";
  description: string;
  shortcut?: string;
  requiresResource?: boolean;
  input: TInput;
  authorize: (context: ActionContext) => void | Promise<void>;
  execute: (input: z.infer<TInput>, context: ActionContext) => TResult | Promise<TResult>;
  availability?: (context: ActionContext) => ActionAvailability | Promise<ActionAvailability>;
  auditEventType?: string;
  optimisticPolicy?: "none" | "optimistic" | "rollback";
  reversible?: boolean;
  undo?: string;
  compensatingAction?: string;
};

const definitions = new Map<string, ActionDefinition>();
let coreActionsLoaded = false;

async function ensureCoreActions() {
  if (coreActionsLoaded) return;
  coreActionsLoaded = true;
  await import("./core");
}

export function registerAction<TInput extends z.ZodTypeAny, TResult>(definition: ActionDefinition<TInput, TResult>) {
  if (definitions.has(definition.id)) throw new Error(`Action already registered: ${definition.id}`);
  definitions.set(definition.id, definition as ActionDefinition);
  return definition;
}

export function getAction(id: string) { return definitions.get(id); }
export async function listActions(context?: ActionContext) {
  await ensureCoreActions();
  return Promise.all([...definitions.values()].map(async (definition) => {
    const availability = context && definition.availability ? await definition.availability(context) : context && definition.requiresResource && !context.resource.id && !context.resource.teamId ? { available: false as const, reason: "Select a workspace resource first." } : { available: true as const };
    return { id: definition.id, label: definition.label, category: definition.category, description: definition.description, shortcut: definition.shortcut, requiresResource: definition.requiresResource ?? false, available: availability.available, disabledReason: availability.available ? undefined : availability.reason, auditEventType: definition.auditEventType, optimisticPolicy: definition.optimisticPolicy ?? "none", reversible: definition.reversible, undo: definition.undo, compensatingAction: definition.compensatingAction };
  }));
}

export async function executeAction(id: string, rawInput: unknown, context: ActionContext) {
  await ensureCoreActions();
  const definition = definitions.get(id);
  if (!definition) { const error = new Error(`Unknown action: ${id}`); Object.assign(error, { code: "NOT_FOUND" }); throw error; }
  if (definition.availability) { const availability = await definition.availability(context); if (!availability.available) throw Object.assign(new Error(availability.reason), { code: "FORBIDDEN" }); }
  await definition.authorize(context);
  const input = definition.input.parse(rawInput);
  return definition.execute(input, context);
}
