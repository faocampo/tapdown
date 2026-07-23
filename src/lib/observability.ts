import { createHash } from "node:crypto";

type PoolSnapshot = {
  total: number;
  idle: number;
  waiting: number;
  max: number;
  sampledAt: string;
};

type DbTelemetryState = {
  queryCount: number;
  totalQueryDurationMs: number;
  slowQueryCount: number;
  transactionRetryCount: number;
  poolErrorCount: number;
  poolTimeoutCount: number;
  requestCount: number;
  totalRequestDurationMs: number;
  pool?: PoolSnapshot;
};

type SecurityEvent =
  | "idempotency_conflict"
  | "quota_denied"
  | "request_body_rejected"
  | "transaction_rollback"
  | "worker_budget_exceeded"
  | "worker_cancelled";

const allowedSecurityFields = new Set([
  "request_id",
  "workspace_id",
  "actor_id",
  "action",
  "resource_id",
  "scope",
  "reason",
  "status",
  "max_bytes",
  "retry_after_seconds",
  "job_id",
  "job_type",
  "budget",
  "consumed",
]);

declare global {
  var __curveDbTelemetry: DbTelemetryState | undefined;
}

function state(): DbTelemetryState {
  return globalThis.__curveDbTelemetry ??= {
    queryCount: 0,
    totalQueryDurationMs: 0,
    slowQueryCount: 0,
    transactionRetryCount: 0,
    poolErrorCount: 0,
    poolTimeoutCount: 0,
    requestCount: 0,
    totalRequestDurationMs: 0,
  };
}

export function queryHash(query: string) {
  return createHash("sha256").update(query).digest("hex").slice(0, 16);
}

export function recordDbQuery(durationMs: number, slowQueryMs: number, hash?: string) {
  const current = state();
  current.queryCount += 1;
  current.totalQueryDurationMs += Math.max(0, durationMs);
  if (durationMs >= slowQueryMs) {
    current.slowQueryCount += 1;
    console.warn(JSON.stringify({ event: "db_query_slow", duration_ms: Math.round(durationMs), query_hash: hash }));
  }
}

export function recordTransactionRetry(operation: string, attempt: number, errorCode?: string) {
  state().transactionRetryCount += 1;
  console.warn(JSON.stringify({ event: "db_transaction_retry", operation, attempt, error_code: errorCode }));
}

export function recordDbPoolError(error: unknown) {
  const message = error instanceof Error ? error.message : "Unknown pool error";
  const safeMessage = message.replace(/postgres(?:ql)?:\/\/[^\s]+/gi, "postgres://[redacted]").replace(/(password|token|secret)=([^&\s]+)/gi, "$1=[redacted]");
  state().poolErrorCount += 1;
  if (/timeout|timed out|ETIMEDOUT/i.test(safeMessage)) state().poolTimeoutCount += 1;
  console.error(JSON.stringify({ event: "db_pool_error", error: safeMessage }));
}

export function recordPoolSnapshot(snapshot: Omit<PoolSnapshot, "sampledAt">) {
  state().pool = { ...snapshot, sampledAt: new Date().toISOString() };
}

export function recordRequestDuration(durationMs: number, requestId: string, status: number) {
  const current = state();
  current.requestCount += 1;
  current.totalRequestDurationMs += Math.max(0, durationMs);
  if (durationMs >= Number(process.env.OBSERVABILITY_SLOW_REQUEST_MS ?? 500)) {
    console.info(JSON.stringify({ event: "api_request_slow", request_id: requestId, duration_ms: Math.round(durationMs), status }));
  }
}

/**
 * Emits an allowlisted, payload-free security event. Values are identifiers,
 * counters, or stable reason codes; request bodies and credentials are never
 * accepted by this API.
 */
export function recordSecurityEvent(event: SecurityEvent, fields: Record<string, string | number | boolean | undefined>) {
  const safeFields = Object.fromEntries(
    Object.entries(fields).filter(([key, value]) => allowedSecurityFields.has(key) && value !== undefined),
  );
  console.warn(JSON.stringify({ event, ...safeFields }));
}

export function getDbTelemetry() {
  const current = state();
  return {
    queries: { count: current.queryCount, totalDurationMs: Math.round(current.totalQueryDurationMs), averageDurationMs: current.queryCount ? Math.round(current.totalQueryDurationMs / current.queryCount) : 0, slowCount: current.slowQueryCount },
    transactions: { retryCount: current.transactionRetryCount },
    pool: current.pool ?? null,
    errors: { count: current.poolErrorCount, timeoutCount: current.poolTimeoutCount },
    requests: { count: current.requestCount, averageDurationMs: current.requestCount ? Math.round(current.totalRequestDurationMs / current.requestCount) : 0 },
  };
}

export function resetDbTelemetryForTests() {
  globalThis.__curveDbTelemetry = undefined;
}

export async function withTransactionRetry<T>(operation: (attempt: number) => Promise<T>, operationName: string, maxRetries = Number(process.env.DB_TRANSACTION_RETRY_LIMIT ?? 2)) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await operation(attempt);
    } catch (error) {
      const code = error && typeof error === "object" && "code" in error && typeof error.code === "string" ? error.code : undefined;
      const sqlState = error && typeof error === "object" && "meta" in error && error.meta && typeof error.meta === "object" && "code" in error.meta && typeof error.meta.code === "string" ? error.meta.code : undefined;
      const retryable = code === "P2034" || sqlState === "40001" || sqlState === "40P01";
      recordSecurityEvent("transaction_rollback", { action: operationName, reason: code ?? sqlState ?? "application_error", status: retryable ? "retryable" : "final" });
      if (!retryable || attempt >= maxRetries) throw error;
      recordTransactionRetry(operationName, attempt + 1, code ?? sqlState);
      await new Promise((resolve) => setTimeout(resolve, Math.min(250, 25 * 2 ** attempt)));
    }
  }
}
