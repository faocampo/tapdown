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
export type AgentRunCreateInput = z.infer<typeof agentRunCreateSchema>;
