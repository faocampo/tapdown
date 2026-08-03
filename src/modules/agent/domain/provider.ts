export type ProviderRunContext = { runId: string; workspaceId: string; repositoryUrl: string; sourceRevision: string; filesystemRoot: string; taskPacket?: unknown; allowedCommands: string[]; deniedPaths: string[]; allowExternalNetwork: boolean; maxRuntimeSec: number; maxBudgetCents: number };
export type ProviderEvent = { type: "log" | "question" | "approval_required" | "artifact" | "completed" | "failed"; payload: Record<string, unknown>; occurredAt: string };
export type ProviderHandle = { providerRunId: string };
export type ProviderArtifact = { kind: "branch" | "commit" | "patch" | "test_result" | "screenshot" | "review" | "failure"; uri: string; checksum: string; metadata?: Record<string, unknown> };

export interface AgentProviderAdapter {
  readonly provider: string;
  prepare(context: ProviderRunContext): Promise<{ preparedId: string }>;
  start(preparedId: string): Promise<ProviderHandle>;
  stream(handle: ProviderHandle, onEvent: (event: ProviderEvent) => Promise<void>): Promise<void>;
  ask(handle: ProviderHandle, question: string): Promise<void>;
  approve(handle: ProviderHandle, approvalId: string): Promise<void>;
  cancel(handle: ProviderHandle): Promise<void>;
  collectArtifacts(handle: ProviderHandle): Promise<ProviderArtifact[]>;
  verifyCompletion(handle: ProviderHandle): Promise<{ verified: boolean; reason?: string }>;
  cleanup?(handle: ProviderHandle): Promise<void>;
}

const adapters = new Map<string, AgentProviderAdapter>();
export function registerAgentProviderAdapter(adapter: AgentProviderAdapter) { adapters.set(adapter.provider, adapter); }
export function getAgentProviderAdapter(provider: string) { return adapters.get(provider); }
export function listAgentProviderAdapters() { return [...adapters.keys()]; }

export function validateExecutionCommand(command: string, context: Pick<ProviderRunContext, "allowedCommands" | "deniedPaths">) {
  const normalized = command.trim(); if (!normalized) return { allowed: false, reason: "Command is empty." };
  if (context.allowedCommands.length && !context.allowedCommands.some((allowed) => normalized === allowed || normalized.startsWith(`${allowed} `))) return { allowed: false, reason: "Command is not in the execution policy allowlist." };
  if (context.deniedPaths.some((path) => normalized.includes(path))) return { allowed: false, reason: "Command references a denied path." };
  return { allowed: true as const };
}

export function redactAgentText(value: string) { return value.replace(/(token|secret|password|api[_-]?key)\s*[:=]\s*[^\s,;]+/gi, "$1=[REDACTED]").replace(/\bsk-[A-Za-z0-9_-]{12,}\b/g, "[REDACTED]"); }
