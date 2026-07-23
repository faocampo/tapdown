import { executeAction, type ActionContext } from "./registry";

/** Shared mutation boundary for REST, MCP, and provider-action adapters. */
export function executeCanonicalAction(actionId: string, input: unknown, context: ActionContext) {
  return executeAction(actionId, input, context);
}
