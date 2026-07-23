import { createHash } from "node:crypto";
import { Prisma } from "@/generated/prisma/client";
import type { TransitionActor } from "@/modules/kanban/domain/types";
import { recordSecurityEvent } from "@/lib/observability";
import { FixedWindowRateLimiter } from "@/lib/rate-limit";

type QuotaKind = "user" | "workspace" | "integration";
type QuotaClient = Pick<Prisma.TransactionClient, "$queryRaw">;
type QuotaDecision = { allowed: boolean; remaining: number; retryAfterSeconds: number };

const demoUserLimiter = new FixedWindowRateLimiter(600, 60_000);
const demoWorkspaceLimiter = new FixedWindowRateLimiter(6_000, 60_000);

function scopeHash(kind: QuotaKind, value: string) {
  return createHash("sha256").update(`${kind}\0${value}`).digest("hex");
}

function limited(scope: QuotaKind, decision: QuotaDecision, context: { workspaceId?: string; actorId?: string }): never {
  recordSecurityEvent("quota_denied", {
    workspace_id: context.workspaceId,
    actor_id: context.actorId,
    scope,
    reason: "fixed_window_exhausted",
    retry_after_seconds: decision.retryAfterSeconds,
  });
  throw Object.assign(new Error(`${scope[0]!.toUpperCase()}${scope.slice(1)} request quota exceeded.`), {
    code: "RATE_LIMITED",
    details: { scope, retryAfterSeconds: decision.retryAfterSeconds },
  });
}

export async function consumeDurableQuota(
  client: QuotaClient,
  kind: QuotaKind,
  identity: string,
  limit: number,
  windowSeconds = 60,
): Promise<QuotaDecision> {
  const rows = await client.$queryRaw<QuotaDecision[]>(Prisma.sql`
    SELECT allowed, remaining, retry_after_seconds AS "retryAfterSeconds"
    FROM public.consume_request_quota(${kind}, ${scopeHash(kind, identity)}, ${limit}, ${windowSeconds})
  `);
  const decision = rows[0];
  if (!decision) throw new Error("The request quota service returned no decision.");
  return decision;
}

export async function enforceActorRequestQuotas(
  client: QuotaClient,
  actor: TransitionActor,
  limits: { user?: number; workspace?: number } = {},
) {
  const userDecision = await consumeDurableQuota(client, "user", `${actor.workspaceId}:${actor.userId}`, limits.user ?? 600);
  if (!userDecision.allowed) limited("user", userDecision, { workspaceId: actor.workspaceId, actorId: actor.userId });
  const workspaceDecision = await consumeDurableQuota(client, "workspace", actor.workspaceId, limits.workspace ?? 6_000);
  if (!workspaceDecision.allowed) limited("workspace", workspaceDecision, { workspaceId: actor.workspaceId, actorId: actor.userId });
}

export function enforceDemoActorRequestQuotas(actor: TransitionActor) {
  const userDecision = demoUserLimiter.consume(`${actor.workspaceId}:${actor.userId}`);
  if (!userDecision.allowed) limited("user", userDecision, { workspaceId: actor.workspaceId, actorId: actor.userId });
  const workspaceDecision = demoWorkspaceLimiter.consume(actor.workspaceId);
  if (!workspaceDecision.allowed) limited("workspace", workspaceDecision, { workspaceId: actor.workspaceId, actorId: actor.userId });
}

export async function enforceIntegrationRequestQuota(client: QuotaClient, workspaceId: string, integrationId: string, limit = 1_200) {
  const decision = await consumeDurableQuota(client, "integration", `${workspaceId}:${integrationId}`, limit);
  if (!decision.allowed) limited("integration", decision, { workspaceId });
}
