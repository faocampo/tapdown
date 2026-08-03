import { createHash } from "node:crypto";

export const QUERY_LATENCY_BUCKETS_MS = [5, 10, 25, 50, 100, 250, 500, 1_000, 5_000] as const;

type PoolSnapshot = {
  total: number;
  idle: number;
  waiting: number;
  max: number;
  active: number;
  utilizationPercent: number;
  saturated: boolean;
  sampledAt: string;
};

type DbTelemetryState = {
  queryCount: number;
  totalQueryDurationMs: number;
  maximumQueryDurationMs: number;
  queryLatencyBuckets: Record<string, number>;
  slowQueryCount: number;
  transactionRetryCount: number;
  poolErrorCount: number;
  poolTimeoutCount: number;
  poolPeakTotal: number;
  poolPeakWaiting: number;
  poolSaturationCount: number;
  poolSaturationDurationMs: number;
  poolSaturatedSinceMs?: number;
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
  var __curveDbTelemetryReporter: { timer: ReturnType<typeof setInterval>; stop: () => void } | undefined;
}

function emptyQueryLatencyBuckets() {
  return Object.fromEntries([
    ...QUERY_LATENCY_BUCKETS_MS.map((upperBound) => [`le_${upperBound}`, 0] as const),
    ["gt_5000", 0] as const,
  ]);
}

function state(): DbTelemetryState {
  return globalThis.__curveDbTelemetry ??= {
    queryCount: 0,
    totalQueryDurationMs: 0,
    maximumQueryDurationMs: 0,
    queryLatencyBuckets: emptyQueryLatencyBuckets(),
    slowQueryCount: 0,
    transactionRetryCount: 0,
    poolErrorCount: 0,
    poolTimeoutCount: 0,
    poolPeakTotal: 0,
    poolPeakWaiting: 0,
    poolSaturationCount: 0,
    poolSaturationDurationMs: 0,
    requestCount: 0,
    totalRequestDurationMs: 0,
  };
}

export function queryHash(query: string) {
  return createHash("sha256").update(query).digest("hex").slice(0, 16);
}

export function recordDbQuery(durationMs: number, slowQueryMs: number, hash?: string) {
  const current = state();
  const normalizedDuration = Math.max(0, durationMs);
  current.queryCount += 1;
  current.totalQueryDurationMs += normalizedDuration;
  current.maximumQueryDurationMs = Math.max(current.maximumQueryDurationMs, normalizedDuration);
  let bucketed = false;
  for (const upperBound of QUERY_LATENCY_BUCKETS_MS) {
    if (normalizedDuration <= upperBound) {
      current.queryLatencyBuckets[`le_${upperBound}`] += 1;
      bucketed = true;
    }
  }
  if (!bucketed) current.queryLatencyBuckets.gt_5000 += 1;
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

export function recordPoolSnapshot(
  snapshot: Pick<PoolSnapshot, "total" | "idle" | "waiting" | "max">,
  options: { saturationThresholdPercent?: number; nowMs?: number } = {},
) {
  const current = state();
  const nowMs = options.nowMs ?? Date.now();
  const threshold = options.saturationThresholdPercent ?? 90;
  const active = Math.max(0, snapshot.total - snapshot.idle);
  const utilizationPercent = snapshot.max > 0 ? Math.min(100, Math.round(active / snapshot.max * 100)) : 0;
  const saturated = snapshot.waiting > 0 || utilizationPercent >= threshold;
  const previouslySaturated = current.pool?.saturated ?? false;
  current.poolPeakTotal = Math.max(current.poolPeakTotal, snapshot.total);
  current.poolPeakWaiting = Math.max(current.poolPeakWaiting, snapshot.waiting);
  if (saturated && !previouslySaturated) {
    current.poolSaturationCount += 1;
    current.poolSaturatedSinceMs = nowMs;
    console.warn(JSON.stringify({
      event: "db_pool_saturated",
      utilization_percent: utilizationPercent,
      total: snapshot.total,
      idle: snapshot.idle,
      waiting: snapshot.waiting,
      max: snapshot.max,
    }));
  } else if (!saturated && previouslySaturated) {
    const durationMs = Math.max(0, nowMs - (current.poolSaturatedSinceMs ?? nowMs));
    current.poolSaturationDurationMs += durationMs;
    current.poolSaturatedSinceMs = undefined;
    console.info(JSON.stringify({
      event: "db_pool_recovered",
      saturation_duration_ms: durationMs,
      utilization_percent: utilizationPercent,
      total: snapshot.total,
      idle: snapshot.idle,
      waiting: snapshot.waiting,
      max: snapshot.max,
    }));
  }
  current.pool = {
    ...snapshot,
    active,
    utilizationPercent,
    saturated,
    sampledAt: new Date(nowMs).toISOString(),
  };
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

export function getDbTelemetry(nowMs = Date.now()) {
  const current = state();
  const currentSaturationDuration = current.pool?.saturated
    ? Math.max(0, nowMs - (current.poolSaturatedSinceMs ?? nowMs))
    : 0;
  return {
    queries: {
      count: current.queryCount,
      totalDurationMs: Math.round(current.totalQueryDurationMs),
      averageDurationMs: current.queryCount ? Math.round(current.totalQueryDurationMs / current.queryCount) : 0,
      maximumDurationMs: Math.round(current.maximumQueryDurationMs),
      latencyBuckets: { ...current.queryLatencyBuckets },
      slowCount: current.slowQueryCount,
    },
    transactions: { retryCount: current.transactionRetryCount },
    pool: current.pool ? {
      ...current.pool,
      peakTotal: current.poolPeakTotal,
      peakWaiting: current.poolPeakWaiting,
      saturationCount: current.poolSaturationCount,
      saturationDurationMs: current.poolSaturationDurationMs + currentSaturationDuration,
    } : null,
    errors: { count: current.poolErrorCount, timeoutCount: current.poolTimeoutCount },
    requests: { count: current.requestCount, averageDurationMs: current.requestCount ? Math.round(current.totalRequestDurationMs / current.requestCount) : 0 },
  };
}

export function resetDbTelemetryForTests() {
  globalThis.__curveDbTelemetry = undefined;
  stopDbTelemetryReporter();
}

export function emitDbTelemetrySnapshot(
  role: "web" | "worker",
  logger: (payload: string) => void = console.info,
) {
  logger(JSON.stringify({ event: "db_telemetry", role, ...getDbTelemetry() }));
}

export function stopDbTelemetryReporter() {
  globalThis.__curveDbTelemetryReporter?.stop();
}

export function startDbTelemetryReporter(input: {
  role: "web" | "worker";
  intervalMs: number;
  samplePool?: () => unknown;
  logger?: (payload: string) => void;
}) {
  if (!Number.isInteger(input.intervalMs) || input.intervalMs < 1_000 || input.intervalMs > 3_600_000) {
    throw new RangeError("Database telemetry interval must be between 1000 and 3600000 milliseconds.");
  }
  const existing = globalThis.__curveDbTelemetryReporter;
  if (existing) return existing.stop;
  const report = () => {
    input.samplePool?.();
    emitDbTelemetrySnapshot(input.role, input.logger);
  };
  report();
  const timer = setInterval(report, input.intervalMs);
  timer.unref?.();
  const reporter = {
    timer,
    stop: () => {
      if (globalThis.__curveDbTelemetryReporter !== reporter) return;
      clearInterval(timer);
      globalThis.__curveDbTelemetryReporter = undefined;
    },
  };
  globalThis.__curveDbTelemetryReporter = reporter;
  return reporter.stop;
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
