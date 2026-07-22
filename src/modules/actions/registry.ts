import { z } from "zod";
import type { TransitionActor } from "@/modules/kanban/domain/types";

export type ActionContext = {
  actor: TransitionActor;
  resource: { workspaceId: string; teamId?: string; id?: string };
  requestId: string;
};

export type ActionDefinition<TInput extends z.ZodTypeAny = z.ZodTypeAny, TResult = unknown> = {
  id: string;
  description: string;
  input: TInput;
  authorize: (context: ActionContext) => void | Promise<void>;
  execute: (input: z.infer<TInput>, context: ActionContext) => TResult | Promise<TResult>;
  reversible?: boolean;
  undo?: string;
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
export async function listActions() { await ensureCoreActions(); return [...definitions.values()].map((definition) => ({ id: definition.id, description: definition.description, reversible: definition.reversible, undo: definition.undo })); }

export async function executeAction(id: string, rawInput: unknown, context: ActionContext) {
  await ensureCoreActions();
  const definition = definitions.get(id);
  if (!definition) { const error = new Error(`Unknown action: ${id}`); Object.assign(error, { code: "NOT_FOUND" }); throw error; }
  await definition.authorize(context);
  const input = definition.input.parse(rawInput);
  return definition.execute(input, context);
}
