import { z } from "zod";

export const agentRunCreateSchema = z.object({
  teamId: z.string().uuid(),
  issueId: z.string().uuid().optional(),
  projectId: z.string().uuid().optional(),
  providerConnectionId: z.string().uuid(),
  environmentId: z.string().uuid(),
  executionPolicyId: z.string().uuid(),
  sourceRevision: z.string().trim().min(1).max(200),
  accountableUserId: z.string().uuid().optional(),
  acceptanceCriteria: z.array(z.string().trim().min(1).max(500)).max(30).default([]),
  selectedCommentIds: z.array(z.string().uuid()).max(50).default([]),
});

export const agentRunStateSchema = z.enum(["queued", "provisioning", "running", "awaiting_input", "awaiting_approval", "completed", "failed", "cancelled", "expired"]);
export const approvalClassSchema = z.enum(["secret_access", "external_network", "command_elevation", "pull_request", "merge", "deployment", "data_mutation", "budget_increase"]);
export const approvalDecisionSchema = z.object({ decision: z.enum(["approved", "rejected"]), reason: z.string().trim().min(1).max(2000) });
const agentConfigurationBaseSchema = z.object({ name: z.string().trim().min(1).max(120) });
export const agentConfigurationMutationSchema = z.discriminatedUnion("kind", [
  agentConfigurationBaseSchema.extend({ kind: z.literal("provider"), provider: z.string().trim().min(1).max(80), credentialRef: z.string().trim().min(1).max(240), allowedScopes: z.array(z.string().trim().min(1).max(120)).max(30).default([]) }),
  agentConfigurationBaseSchema.extend({ kind: z.literal("environment"), repositoryUrl: z.string().url().max(1000), defaultRevision: z.string().trim().max(200).optional(), filesystemRoot: z.string().trim().min(1).max(500), networkPolicy: z.record(z.string(), z.unknown()).default({}), commandPolicy: z.record(z.string(), z.unknown()).default({}), maxRuntimeSec: z.number().int().min(60).max(86_400).default(3_600), maxBudgetCents: z.number().int().min(0).max(10_000_000).default(0) }),
  agentConfigurationBaseSchema.extend({ kind: z.literal("policy"), allowedProviders: z.array(z.string().trim().min(1).max(80)).max(30).default([]), allowedCommands: z.array(z.string().trim().min(1).max(300)).max(100).default([]), deniedPaths: z.array(z.string().trim().min(1).max(500)).max(100).default([]), approvalClasses: z.array(approvalClassSchema).max(20).default([]), allowExternalNetwork: z.boolean().default(false), allowPullRequest: z.boolean().default(false), allowMerge: z.boolean().default(false), allowDeployment: z.boolean().default(false), maxRuntimeSec: z.number().int().min(60).max(86_400).default(3_600), maxBudgetCents: z.number().int().min(0).max(10_000_000).default(0) }),
]);
export type AgentRunCreateInput = z.infer<typeof agentRunCreateSchema>;
