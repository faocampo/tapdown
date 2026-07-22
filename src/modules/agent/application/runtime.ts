import { createHash } from "node:crypto";
import { Prisma } from "@/generated/prisma/client";
import { getPrisma } from "@/lib/db";
import { assertAuthorized, assertTeamAccess } from "@/lib/auth/authorization";
import type { TransitionActor } from "@/modules/kanban/domain/types";
import { agentConfigurationMutationSchema, agentRunCreateSchema, approvalClassSchema, type AgentRunCreateInput } from "./schemas";

const isPostgresMode = () => process.env.KANBAN_PERSISTENCE_MODE === "postgres";
type RunState = "queued" | "provisioning" | "running" | "awaiting_input" | "awaiting_approval" | "completed" | "failed" | "cancelled" | "expired";
const transitions: Record<RunState, RunState[]> = { queued: ["provisioning", "cancelled", "expired"], provisioning: ["running", "failed", "cancelled", "expired"], running: ["awaiting_input", "awaiting_approval", "completed", "failed", "cancelled", "expired"], awaiting_input: ["running", "cancelled", "expired"], awaiting_approval: ["running", "cancelled", "expired"], completed: [], failed: [], cancelled: [], expired: [] };

function forbidden(message: string): never { throw Object.assign(new Error(message), { code: "FORBIDDEN" }); }
function notFound(message: string): never { throw Object.assign(new Error(message), { code: "NOT_FOUND" }); }
export function isValidAgentRunTransition(from: RunState, to: RunState) { return transitions[from].includes(to); }
function validateTransition(from: RunState, to: RunState) { if (!isValidAgentRunTransition(from, to)) throw Object.assign(new Error(`Agent run cannot transition from ${from} to ${to}.`), { code: "CONFLICT" }); }

async function authorizeTeam(actor: TransitionActor, teamId: string) { assertTeamAccess(actor, actor.workspaceId, teamId, "agent.run.start"); }

type SafeAgentConfiguration = { providers: Array<Record<string, unknown>>; environments: Array<Record<string, unknown>>; policies: Array<Record<string, unknown>> };
const demoAgentConfiguration: SafeAgentConfiguration = { providers: [], environments: [], policies: [] };
const configurationManager = (actor: TransitionActor) => { if (actor.role !== "admin" && actor.role !== "manager") forbidden("A team manager or workspace administrator is required."); };
const safeProvider = (row: { id: string; name: string; provider: string; allowedScopes?: unknown; status?: string }) => ({ id: row.id, name: row.name, provider: row.provider, allowedScopes: row.allowedScopes ?? [], status: row.status ?? "active" });

export async function listAgentConfiguration(actor: TransitionActor) {
  configurationManager(actor);
  if (!isPostgresMode()) return structuredClone(demoAgentConfiguration);
  const prisma = getPrisma();
  const [providers, environments, policies] = await Promise.all([
    prisma.agentProviderConnection.findMany({ where: { workspaceId: actor.workspaceId, status: "active" }, select: { id: true, name: true, provider: true, allowedScopes: true, status: true }, orderBy: { name: "asc" } }),
    prisma.agentEnvironment.findMany({ where: { workspaceId: actor.workspaceId, status: "active" }, select: { id: true, name: true, repositoryUrl: true, defaultRevision: true, filesystemRoot: true, networkPolicy: true, commandPolicy: true, maxRuntimeSec: true, maxBudgetCents: true, status: true }, orderBy: { name: "asc" } }),
    prisma.executionPolicy.findMany({ where: { workspaceId: actor.workspaceId, isActive: true }, select: { id: true, name: true, version: true, allowedProviders: true, allowedCommands: true, deniedPaths: true, approvalClasses: true, allowExternalNetwork: true, allowPullRequest: true, allowMerge: true, allowDeployment: true, maxRuntimeSec: true, maxBudgetCents: true, isActive: true }, orderBy: [{ name: "asc" }, { version: "desc" }] }),
  ]);
  return { providers, environments, policies };
}

export async function createAgentConfiguration(actor: TransitionActor, rawInput: unknown, requestId: string, idempotencyKey?: string) {
  configurationManager(actor);
  const input = agentConfigurationMutationSchema.parse(rawInput);
  if (input.kind === "provider" && /(?:sk-[a-z0-9]|api[_-]?key\s*[:=]|token\s*[:=]|password\s*[:=])/i.test(input.credentialRef)) throw Object.assign(new Error("Store credentials in the configured secret manager and provide only a reference."), { code: "VALIDATION_FAILED" });
  const payloadHash = createHash("sha256").update(JSON.stringify(input)).digest("hex");
  if (!isPostgresMode()) {
    const id = crypto.randomUUID();
    if (input.kind === "provider") demoAgentConfiguration.providers.push(safeProvider({ id, name: input.name, provider: input.provider, allowedScopes: input.allowedScopes }));
    if (input.kind === "environment") demoAgentConfiguration.environments.push({ id, name: input.name, repositoryUrl: input.repositoryUrl, defaultRevision: input.defaultRevision ?? "HEAD", filesystemRoot: input.filesystemRoot, networkPolicy: input.networkPolicy, commandPolicy: input.commandPolicy, maxRuntimeSec: input.maxRuntimeSec, maxBudgetCents: input.maxBudgetCents, status: "active" });
    if (input.kind === "policy") demoAgentConfiguration.policies.push({ id, name: input.name, version: 1, allowedProviders: input.allowedProviders, allowedCommands: input.allowedCommands, deniedPaths: input.deniedPaths, approvalClasses: input.approvalClasses, allowExternalNetwork: input.allowExternalNetwork, allowPullRequest: input.allowPullRequest, allowMerge: input.allowMerge, allowDeployment: input.allowDeployment, maxRuntimeSec: input.maxRuntimeSec, maxBudgetCents: input.maxBudgetCents, isActive: true });
    return { id, kind: input.kind, name: input.name, status: "active" };
  }
  const prisma = getPrisma();
  return prisma.$transaction(async (tx) => {
    if (idempotencyKey) {
      const replay = await tx.idempotencyKey.findUnique({ where: { workspaceId_actorId_keyHash: { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: idempotencyKey } } });
      if (replay) { if (replay.payloadHash !== payloadHash) throw Object.assign(new Error("The idempotency key was already used with a different request."), { code: "CONFLICT" }); return JSON.parse(JSON.stringify(replay.response)); }
    }
    const existing = input.kind === "provider" ? await tx.agentProviderConnection.findFirst({ where: { workspaceId: actor.workspaceId, name: input.name } }) : input.kind === "environment" ? await tx.agentEnvironment.findFirst({ where: { workspaceId: actor.workspaceId, name: input.name } }) : await tx.executionPolicy.findFirst({ where: { workspaceId: actor.workspaceId, name: input.name, isActive: true } });
    if (existing) throw Object.assign(new Error("An active agent configuration with this name already exists."), { code: "CONFLICT" });
    let response: Record<string, unknown>;
    if (input.kind === "provider") {
      const row = await tx.agentProviderConnection.create({ data: { workspaceId: actor.workspaceId, name: input.name, provider: input.provider, credentialRef: input.credentialRef, allowedScopes: input.allowedScopes as Prisma.InputJsonValue, createdBy: actor.userId } });
      response = { id: row.id, kind: input.kind, name: row.name, provider: row.provider, allowedScopes: row.allowedScopes, status: row.status };
    } else if (input.kind === "environment") {
      const row = await tx.agentEnvironment.create({ data: { workspaceId: actor.workspaceId, name: input.name, repositoryUrl: input.repositoryUrl, defaultRevision: input.defaultRevision, filesystemRoot: input.filesystemRoot, networkPolicy: input.networkPolicy as Prisma.InputJsonValue, commandPolicy: input.commandPolicy as Prisma.InputJsonValue, maxRuntimeSec: input.maxRuntimeSec, maxBudgetCents: input.maxBudgetCents, createdBy: actor.userId } });
      response = { id: row.id, kind: input.kind, name: row.name, repositoryUrl: row.repositoryUrl, defaultRevision: row.defaultRevision, filesystemRoot: row.filesystemRoot, networkPolicy: row.networkPolicy, commandPolicy: row.commandPolicy, maxRuntimeSec: row.maxRuntimeSec, maxBudgetCents: row.maxBudgetCents, status: row.status };
    } else {
      await tx.executionPolicy.updateMany({ where: { workspaceId: actor.workspaceId, name: input.name, isActive: true }, data: { isActive: false } });
      const latest = await tx.executionPolicy.aggregate({ where: { workspaceId: actor.workspaceId, name: input.name }, _max: { version: true } });
      const row = await tx.executionPolicy.create({ data: { workspaceId: actor.workspaceId, name: input.name, version: (latest._max.version ?? 0) + 1, isActive: true, allowedProviders: input.allowedProviders as Prisma.InputJsonValue, allowedCommands: input.allowedCommands as Prisma.InputJsonValue, deniedPaths: input.deniedPaths as Prisma.InputJsonValue, approvalClasses: input.approvalClasses as Prisma.InputJsonValue, allowExternalNetwork: input.allowExternalNetwork, allowPullRequest: input.allowPullRequest, allowMerge: input.allowMerge, allowDeployment: input.allowDeployment, maxRuntimeSec: input.maxRuntimeSec, maxBudgetCents: input.maxBudgetCents, createdBy: actor.userId } });
      response = { id: row.id, kind: input.kind, name: row.name, version: row.version, allowedProviders: row.allowedProviders, allowedCommands: row.allowedCommands, deniedPaths: row.deniedPaths, approvalClasses: row.approvalClasses, allowExternalNetwork: row.allowExternalNetwork, allowPullRequest: row.allowPullRequest, allowMerge: row.allowMerge, allowDeployment: row.allowDeployment, maxRuntimeSec: row.maxRuntimeSec, maxBudgetCents: row.maxBudgetCents, isActive: row.isActive };
    }
    await tx.activity.create({ data: { workspaceId: actor.workspaceId, actorId: actor.userId, eventType: `agent.configuration.${input.kind}.created`, newValue: { id: String(response.id), name: input.name, kind: input.kind }, requestId } });
    if (idempotencyKey) await tx.idempotencyKey.create({ data: { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: idempotencyKey, payloadHash, response: response as Prisma.InputJsonValue, expiresAt: new Date(Date.now() + 86_400_000) } });
    return response;
  });
}

export async function createAgentRun(actor: TransitionActor, rawInput: AgentRunCreateInput, requestId: string, idempotencyKey?: string) {
  const input = agentRunCreateSchema.parse(rawInput);
  await authorizeTeam(actor, input.teamId);
  assertAuthorized(actor, "agent.run.start", { workspaceId: actor.workspaceId, teamId: input.teamId });
  if (!isPostgresMode()) return { id: crypto.randomUUID(), workspaceId: actor.workspaceId, teamId: input.teamId, issueId: input.issueId, state: "queued", sourceRevision: input.sourceRevision, taskPacketHash: createHash("sha256").update(JSON.stringify(input)).digest("hex"), requestedBy: actor.userId, createdAt: new Date().toISOString() };
  const prisma = getPrisma();
  return prisma.$transaction(async (tx) => {
    const payloadHash = createHash("sha256").update(JSON.stringify(input)).digest("hex");
    if (idempotencyKey) {
      const replay = await tx.idempotencyKey.findUnique({ where: { workspaceId_actorId_keyHash: { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: idempotencyKey } } });
      if (replay) {
        if (replay.payloadHash !== payloadHash) throw Object.assign(new Error("The idempotency key was already used with a different request."), { code: "CONFLICT" });
        return JSON.parse(JSON.stringify(replay.response));
      }
    }
    const [provider, environment, policy] = await Promise.all([
      tx.agentProviderConnection.findFirst({ where: { id: input.providerConnectionId, workspaceId: actor.workspaceId, status: "active" } }),
      tx.agentEnvironment.findFirst({ where: { id: input.environmentId, workspaceId: actor.workspaceId, status: "active" } }),
      tx.executionPolicy.findFirst({ where: { id: input.executionPolicyId, workspaceId: actor.workspaceId, isActive: true } }),
    ]);
    if (!provider || !environment || !policy) notFound("The provider, environment, or execution policy is not available.");
    const allowedProviders = Array.isArray(policy.allowedProviders) ? policy.allowedProviders.map(String) : [];
    if (allowedProviders.length && !allowedProviders.includes(provider.provider)) forbidden("The execution policy does not allow this provider.");
    let issue: { id: string; teamId: string; identifier: string; title: string; description: Prisma.JsonValue; version: number } | null = null;
    if (input.issueId) {
      issue = await tx.issue.findFirst({ where: { id: input.issueId, workspaceId: actor.workspaceId, teamId: input.teamId, archivedAt: null }, select: { id: true, teamId: true, identifier: true, title: true, description: true, version: true } });
      if (!issue) notFound("The issue is not visible in the selected team.");
    }
    const selectedComments = input.selectedCommentIds.length ? await tx.comment.findMany({ where: { id: { in: input.selectedCommentIds }, workspaceId: actor.workspaceId, issueId: input.issueId, deletedAt: null }, select: { id: true, plaintext: true, authorId: true, createdAt: true }, orderBy: { createdAt: "asc" } }) : [];
    if (selectedComments.length !== input.selectedCommentIds.length) notFound("One or more selected comments are not visible on the issue.");
    const packet = { issue: issue ? { id: issue.id, identifier: issue.identifier, title: issue.title, description: issue.description, version: issue.version } : undefined, acceptanceCriteria: input.acceptanceCriteria, selectedComments, repository: { provider: provider.provider, repositoryUrl: environment.repositoryUrl, revision: input.sourceRevision }, policy: { id: policy.id, version: policy.version }, capturedAt: new Date().toISOString() };
    const taskPacketHash = createHash("sha256").update(JSON.stringify(packet)).digest("hex");
    const run = await tx.agentRun.create({ data: { workspaceId: actor.workspaceId, teamId: input.teamId, issueId: input.issueId, projectId: input.projectId, providerConnectionId: provider.id, environmentId: environment.id, executionPolicyId: policy.id, state: "queued", accountableUserId: input.accountableUserId ?? actor.userId, requestedBy: actor.userId, sourceRevision: input.sourceRevision, taskPacket: packet as Prisma.InputJsonValue, taskPacketHash, budgetCents: policy.maxBudgetCents } });
    await tx.agentRunEvent.create({ data: { workspaceId: actor.workspaceId, runId: run.id, sequence: 1, type: "run.queued", payload: { requestId, provider: provider.provider, environmentId: environment.id, policyId: policy.id } } });
    await tx.outboxEvent.create({ data: { workspaceId: actor.workspaceId, eventType: "agent.run.queued", aggregateType: "agent_run", aggregateId: run.id, payload: { runId: run.id, provider: provider.provider }, deduplicationKey: `agent-run-queued:${run.id}` } });
    if (idempotencyKey) await tx.idempotencyKey.create({ data: { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: idempotencyKey, payloadHash, response: JSON.parse(JSON.stringify(run)) as Prisma.InputJsonValue, expiresAt: new Date(Date.now() + 86_400_000) } });
    return run;
  });
}

function visibleRunWhere(actor: TransitionActor, id?: string) { return { workspaceId: actor.workspaceId, ...(id ? { id } : {}), ...(actor.role === "admin" ? {} : { teamId: { in: actor.teamIds } }) }; }

export async function listAgentRuns(actor: TransitionActor, issueId?: string) {
  if (!isPostgresMode()) return [];
  return getPrisma().agentRun.findMany({ where: { ...visibleRunWhere(actor), issueId }, orderBy: { createdAt: "desc" }, take: 100, select: { id: true, workspaceId: true, teamId: true, issueId: true, state: true, sourceRevision: true, taskPacketHash: true, requestedBy: true, accountableUserId: true, budgetCents: true, startedAt: true, finishedAt: true, failureReason: true, createdAt: true, updatedAt: true } });
}

export async function getAgentRun(actor: TransitionActor, id: string) {
  if (!isPostgresMode()) notFound("Agent run was not found.");
  const run = await getPrisma().agentRun.findFirst({ where: visibleRunWhere(actor, id) });
  if (!run) notFound("Agent run was not found.");
  const [events, approvals, artifacts] = await Promise.all([getPrisma().agentRunEvent.findMany({ where: { runId: id, workspaceId: actor.workspaceId }, orderBy: { sequence: "asc" } }), getPrisma().agentApproval.findMany({ where: { runId: id, workspaceId: actor.workspaceId }, orderBy: { requestedAt: "asc" } }), getPrisma().agentArtifact.findMany({ where: { runId: id, workspaceId: actor.workspaceId }, orderBy: { createdAt: "asc" } })]);
  return { ...run, events, approvals, artifacts };
}

export async function transitionAgentRun(actor: TransitionActor, id: string, to: RunState, payload: Record<string, unknown>, requestId: string, idempotencyKey?: string) {
  if (!isPostgresMode()) return { id, state: to };
  const prisma = getPrisma();
  return prisma.$transaction(async (tx) => {
    const payloadHash = createHash("sha256").update(JSON.stringify({ id, to, payload })).digest("hex");
    if (idempotencyKey) {
      const replay = await tx.idempotencyKey.findUnique({ where: { workspaceId_actorId_keyHash: { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: idempotencyKey } } });
      if (replay) {
        if (replay.payloadHash !== payloadHash) throw Object.assign(new Error("The idempotency key was already used with a different request."), { code: "CONFLICT" });
        return JSON.parse(JSON.stringify(replay.response));
      }
    }
    await tx.$queryRaw`select pg_advisory_xact_lock(hashtext(${`agent-run:${id}`}))`;
    const run = await tx.agentRun.findFirst({ where: visibleRunWhere(actor, id) }); if (!run) notFound("Agent run was not found.");
    assertAuthorized(actor, "agent.run.start", { workspaceId: actor.workspaceId, teamId: run.teamId ?? undefined });
    validateTransition(run.state as RunState, to);
    const sequence = (await tx.agentRunEvent.aggregate({ where: { runId: id }, _max: { sequence: true } }))._max.sequence ?? 0;
    const now = new Date();
    const updated = await tx.agentRun.update({ where: { id }, data: { state: to, startedAt: to === "running" ? (run.startedAt ?? now) : undefined, finishedAt: ["completed", "failed", "cancelled", "expired"].includes(to) ? now : undefined, failureReason: to === "failed" && typeof payload.reason === "string" ? payload.reason : undefined } });
    await tx.agentRunEvent.create({ data: { workspaceId: actor.workspaceId, runId: id, sequence: sequence + 1, type: `run.${to}`, payload: payload as Prisma.InputJsonValue, actorId: actor.userId } });
    await tx.outboxEvent.create({ data: { workspaceId: actor.workspaceId, eventType: `agent.run.${to}`, aggregateType: "agent_run", aggregateId: id, payload: { runId: id, requestId, ...payload }, deduplicationKey: `agent-run-${id}-${sequence + 1}` } });
    if (idempotencyKey) await tx.idempotencyKey.create({ data: { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: idempotencyKey, payloadHash, response: JSON.parse(JSON.stringify(updated)) as Prisma.InputJsonValue, expiresAt: new Date(Date.now() + 86_400_000) } });
    return updated;
  });
}

export async function requestAgentApproval(actor: TransitionActor, runId: string, rawClass: string, scope: Record<string, unknown>, requestId: string, idempotencyKey?: string) {
  const approvalClass = approvalClassSchema.parse(rawClass);
  if (!isPostgresMode()) return { id: crypto.randomUUID(), runId, class: approvalClass, status: "pending" };
  const prisma = getPrisma();
  return prisma.$transaction(async (tx) => {
    const payloadHash = createHash("sha256").update(JSON.stringify({ runId, rawClass, scope })).digest("hex");
    if (idempotencyKey) {
      const replay = await tx.idempotencyKey.findUnique({ where: { workspaceId_actorId_keyHash: { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: idempotencyKey } } });
      if (replay) {
        if (replay.payloadHash !== payloadHash) throw Object.assign(new Error("The idempotency key was already used with a different request."), { code: "CONFLICT" });
        return JSON.parse(JSON.stringify(replay.response));
      }
    }
    const run = await tx.agentRun.findFirst({ where: visibleRunWhere(actor, runId) }); if (!run) notFound("Agent run was not found.");
    assertAuthorized(actor, "agent.run.start", { workspaceId: actor.workspaceId, teamId: run.teamId ?? undefined });
    const approval = await tx.agentApproval.create({ data: { workspaceId: actor.workspaceId, runId, class: approvalClass, scope: scope as Prisma.InputJsonValue, expiresAt: new Date(Date.now() + 15 * 60_000) } });
    await tx.agentRun.update({ where: { id: runId }, data: { state: "awaiting_approval" } });
    await tx.agentRunEvent.create({ data: { workspaceId: actor.workspaceId, runId, sequence: ((await tx.agentRunEvent.aggregate({ where: { runId }, _max: { sequence: true } }))._max.sequence ?? 0) + 1, type: "approval.requested", payload: { approvalId: approval.id, class: approvalClass, requestId }, actorId: actor.userId } });
    if (idempotencyKey) await tx.idempotencyKey.create({ data: { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: idempotencyKey, payloadHash, response: JSON.parse(JSON.stringify(approval)) as Prisma.InputJsonValue, expiresAt: new Date(Date.now() + 86_400_000) } });
    return approval;
  });
}

export async function decideAgentApproval(actor: TransitionActor, approvalId: string, decision: "approved" | "rejected", reason: string, requestId: string, idempotencyKey?: string) {
  if (!isPostgresMode()) return { id: approvalId, status: decision };
  const prisma = getPrisma();
  return prisma.$transaction(async (tx) => {
    const payloadHash = createHash("sha256").update(JSON.stringify({ approvalId, decision, reason })).digest("hex");
    if (idempotencyKey) {
      const replay = await tx.idempotencyKey.findUnique({ where: { workspaceId_actorId_keyHash: { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: idempotencyKey } } });
      if (replay) {
        if (replay.payloadHash !== payloadHash) throw Object.assign(new Error("The idempotency key was already used with a different request."), { code: "CONFLICT" });
        return JSON.parse(JSON.stringify(replay.response));
      }
    }
    const approval = await tx.agentApproval.findFirst({ where: { id: approvalId, workspaceId: actor.workspaceId, status: "pending" } }); if (!approval) notFound("Approval was not found or is already decided.");
    const run = await tx.agentRun.findFirst({ where: visibleRunWhere(actor, approval.runId), select: { id: true, teamId: true } }); if (!run) notFound("Agent run was not found.");
    assertAuthorized(actor, "agent.run.start", { workspaceId: actor.workspaceId, teamId: run.teamId ?? undefined });
    if (approval.expiresAt <= new Date()) throw Object.assign(new Error("Approval has expired."), { code: "CONFLICT" });
    const updated = await tx.agentApproval.update({ where: { id: approvalId }, data: { status: decision, decidedAt: new Date(), decidedBy: actor.userId, reason } });
    const sequence = (await tx.agentRunEvent.aggregate({ where: { runId: approval.runId }, _max: { sequence: true } }))._max.sequence ?? 0;
    await tx.agentRunEvent.create({ data: { workspaceId: actor.workspaceId, runId: approval.runId, sequence: sequence + 1, type: `approval.${decision}`, payload: { approvalId, reason, requestId }, actorId: actor.userId } });
    if (decision === "rejected") await tx.agentRun.update({ where: { id: approval.runId }, data: { state: "cancelled", finishedAt: new Date(), failureReason: reason } });
    else {
      const pending = await tx.agentApproval.count({ where: { runId: approval.runId, workspaceId: actor.workspaceId, status: "pending" } });
      if (!pending) {
        await tx.agentRun.update({ where: { id: approval.runId, state: "awaiting_approval" }, data: { state: "queued" } });
        await tx.outboxEvent.create({ data: { workspaceId: actor.workspaceId, eventType: "agent.run.queued", aggregateType: "agent_run", aggregateId: approval.runId, payload: { runId: approval.runId, resumedAfterApproval: true }, deduplicationKey: `agent-run-resume:${approval.runId}:${approval.id}` } });
      }
    }
    if (idempotencyKey) await tx.idempotencyKey.create({ data: { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: idempotencyKey, payloadHash, response: JSON.parse(JSON.stringify(updated)) as Prisma.InputJsonValue, expiresAt: new Date(Date.now() + 86_400_000) } });
    return updated;
  });
}
