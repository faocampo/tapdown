import { Prisma } from "@/generated/prisma/client";
import { getPrisma } from "@/lib/db";
import { getAgentProviderAdapter, redactAgentText } from "../domain/provider";
import { registerConfiguredAgentAdapters } from "../infrastructure/command-adapter";
import { approvalClassSchema } from "../application/schemas";

export function requiredApprovalClasses(value: unknown) {
  if (!Array.isArray(value)) return [] as string[];
  return [...new Set(value.map((item) => approvalClassSchema.safeParse(item)).filter((result) => result.success).map((result) => result.data))];
}

export async function dispatchAgentRun(runId: string) {
  if (process.env.KANBAN_PERSISTENCE_MODE !== "postgres") return { status: "skipped", reason: "Persistent agent execution is disabled." };
  registerConfiguredAgentAdapters();
  const prisma = getPrisma();
  const run = await prisma.agentRun.findUnique({ where: { id: runId } });
  if (!run) return { status: "missing" };
  const connection = await prisma.agentProviderConnection.findFirst({ where: { id: run.providerConnectionId, workspaceId: run.workspaceId, status: "active" } });
  const environment = await prisma.agentEnvironment.findFirst({ where: { id: run.environmentId, workspaceId: run.workspaceId, status: "active" } });
  const policy = await prisma.executionPolicy.findFirst({ where: { id: run.executionPolicyId, workspaceId: run.workspaceId, isActive: true } });
  if (!connection || !environment || !policy) return markDispatchFailed(prisma, run.workspaceId, runId, "Execution configuration is incomplete.");
  const adapter = getAgentProviderAdapter(connection.provider);
  if (!adapter) return markDispatchFailed(prisma, run.workspaceId, runId, `No adapter is configured for provider ${connection.provider}.`);
  const claimed = await prisma.agentRun.updateMany({ where: { id: runId, workspaceId: run.workspaceId, state: "queued" }, data: { state: "provisioning" } });
  if (!claimed.count) return { status: "already_claimed" };
  const requiredApprovals = requiredApprovalClasses(policy.approvalClasses);
  if (requiredApprovals.length) {
    await prisma.$transaction(async (tx) => {
      const existing = await tx.agentApproval.findMany({ where: { workspaceId: run.workspaceId, runId, status: "pending" }, select: { class: true } });
      const existingClasses = new Set(existing.map((approval) => approval.class));
      const missing = requiredApprovals.filter((approvalClass) => !existingClasses.has(approvalClass as never));
      if (missing.length) await tx.agentApproval.createMany({ data: missing.map((approvalClass) => ({ workspaceId: run.workspaceId, runId, class: approvalClass as never, scope: { source: "execution_policy", policyId: policy.id } as Prisma.InputJsonValue, expiresAt: new Date(Date.now() + 15 * 60_000) })) });
      await tx.agentRun.update({ where: { id: runId }, data: { state: "awaiting_approval" } });
      const sequence = (await tx.agentRunEvent.aggregate({ where: { runId }, _max: { sequence: true } }))._max.sequence ?? 0;
      await tx.agentRunEvent.create({ data: { workspaceId: run.workspaceId, runId, sequence: sequence + 1, type: "approval.policy_gate", payload: { classes: requiredApprovals, policyId: policy.id } as Prisma.InputJsonValue, actorId: run.requestedBy } });
    });
    return { status: "awaiting_approval", classes: requiredApprovals };
  }
  let handle;
  try {
    await appendRunEvent(prisma, run.workspaceId, runId, "run.provisioning", { provider: connection.provider });
    const prepared = await adapter.prepare({ runId, workspaceId: run.workspaceId, repositoryUrl: environment.repositoryUrl, sourceRevision: run.sourceRevision, filesystemRoot: environment.filesystemRoot, taskPacket: run.taskPacket, allowedCommands: Array.isArray(policy.allowedCommands) ? policy.allowedCommands.map(String) : [], deniedPaths: Array.isArray(policy.deniedPaths) ? policy.deniedPaths.map(String) : [], allowExternalNetwork: policy.allowExternalNetwork, maxRuntimeSec: Math.min(environment.maxRuntimeSec, policy.maxRuntimeSec), maxBudgetCents: Math.min(environment.maxBudgetCents, policy.maxBudgetCents) });
    handle = await adapter.start(prepared.preparedId);
    await prisma.agentRun.update({ where: { id: runId }, data: { state: "running", startedAt: new Date() } });
    await appendRunEvent(prisma, run.workspaceId, runId, "run.running", { provider: connection.provider });
    await adapter.stream(handle, async (event) => appendRunEvent(prisma, run.workspaceId, runId, `provider.${event.type}`, JSON.parse(JSON.stringify({ ...event.payload, text: typeof event.payload.text === "string" ? redactAgentText(event.payload.text) : undefined })) as Prisma.InputJsonValue));
    const verified = await adapter.verifyCompletion(handle);
    const artifacts = await adapter.collectArtifacts(handle);
    const artifactFailure = artifacts.find((artifact) => artifact.kind === "failure");
    const completed = verified.verified && !artifactFailure;
    const completionReason = verified.reason ?? (artifactFailure?.metadata && typeof artifactFailure.metadata.reason === "string" ? artifactFailure.metadata.reason : undefined);
    await prisma.$transaction(async (tx) => {
      if (artifacts.length) await tx.agentArtifact.createMany({ data: artifacts.map((artifact) => ({ workspaceId: run.workspaceId, runId, kind: artifact.kind, uri: artifact.uri, checksum: artifact.checksum, metadata: (artifact.metadata ?? {}) as Prisma.InputJsonValue })) });
      await tx.agentRun.update({ where: { id: runId }, data: { state: completed ? "completed" : "failed", finishedAt: new Date(), failureReason: completed ? undefined : completionReason } });
      const sequence = (await tx.agentRunEvent.aggregate({ where: { runId }, _max: { sequence: true } }))._max.sequence ?? 0;
      await tx.agentRunEvent.create({ data: { workspaceId: run.workspaceId, runId, sequence: sequence + 1, type: completed ? "run.completed" : "run.failed", payload: { verified: completed, reason: completionReason, artifactCount: artifacts.length } as Prisma.InputJsonValue } });
    });
    return { status: completed ? "completed" : "failed", artifacts: artifacts.length, reason: completionReason };
  } catch (error) {
    const reason = error instanceof Error ? error.message : "Agent execution failed.";
    await markDispatchFailed(prisma, run.workspaceId, runId, reason);
    return { status: "failed", reason };
  } finally {
    if (handle && adapter.cleanup) await adapter.cleanup(handle).catch(() => undefined);
  }
}

async function appendRunEvent(prisma: ReturnType<typeof getPrisma>, workspaceId: string, runId: string, type: string, payload: Prisma.InputJsonValue) {
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`select pg_advisory_xact_lock(hashtext(${`agent-run-events:${runId}`}))`;
    const sequence = (await tx.agentRunEvent.aggregate({ where: { runId }, _max: { sequence: true } }))._max.sequence ?? 0;
    await tx.agentRunEvent.create({ data: { workspaceId, runId, sequence: sequence + 1, type, payload } });
  });
}

async function markDispatchFailed(prisma: ReturnType<typeof getPrisma>, workspaceId: string, runId: string, reason: string) {
  await prisma.$transaction(async (tx) => {
    const result = await tx.agentRun.updateMany({ where: { id: runId, workspaceId, state: { in: ["queued", "provisioning", "running"] } }, data: { state: "failed", finishedAt: new Date(), failureReason: reason.slice(0, 2_000) } });
    if (result.count) {
      await tx.$queryRaw`select pg_advisory_xact_lock(hashtext(${`agent-run-events:${runId}`}))`;
      const sequence = (await tx.agentRunEvent.aggregate({ where: { runId }, _max: { sequence: true } }))._max.sequence ?? 0;
      await tx.agentRunEvent.create({ data: { workspaceId, runId, sequence: sequence + 1, type: "run.failed", payload: { reason: reason.slice(0, 2_000) } as Prisma.InputJsonValue } });
    }
  });
  return { status: "failed", reason } as const;
}
