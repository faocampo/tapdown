import os from "node:os";
import fs from "node:fs";
import { randomUUID } from "node:crypto";
import type { PrismaClient } from "@/generated/prisma/client";
import { closeDatabase, getDbPoolSnapshot, getPrisma } from "@/lib/db";
import { getWorkerRuntimeEnvironment } from "@/lib/env";
import { startDbTelemetryReporter } from "@/lib/observability";
import { pollOutboxOnce } from "./outbox";
import { enqueueReviewReminders, enqueueScheduledSignals } from "./scheduled";
import { sanitizeWorkerDiagnostic } from "./diagnostics";

const generatedWorkerId = `${os.hostname().replace(/[^A-Za-z0-9_.:-]/g, "_").slice(0, 48)}:${process.pid}:${randomUUID()}`;
const waitWakeups = new Set<() => void>();
let stopping = false;
let signalHandlersInstalled = false;
let sigtermHandler: (() => void) | undefined;
let sigintHandler: (() => void) | undefined;
let shutdownTimer: NodeJS.Timeout | undefined;

function sleep(milliseconds: number) {
  return new Promise<void>((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      waitWakeups.delete(finish);
      resolve();
    };
    const timer = setTimeout(finish, milliseconds);
    waitWakeups.add(finish);
  });
}

export function requestWorkerShutdown() {
  stopping = true;
  for (const wake of [...waitWakeups]) wake();
}

export function resolveWorkerInstanceId(configuredId?: string) {
  return configuredId ?? generatedWorkerId;
}

export function installWorkerSignalHandlers(input: { workerId: string; shutdownGraceMs: number; onGraceExceeded?: () => void }) {
  if (signalHandlersInstalled) return;
  signalHandlersInstalled = true;
  const shutdown = (signal: NodeJS.Signals) => {
    console.info(JSON.stringify({ event: "worker_shutdown_requested", signal, worker_id: input.workerId, grace_ms: input.shutdownGraceMs }));
    requestWorkerShutdown();
    shutdownTimer ??= setTimeout(() => {
      console.error(JSON.stringify({ event: "worker_shutdown_grace_exceeded", worker_id: input.workerId, grace_ms: input.shutdownGraceMs }));
      input.onGraceExceeded?.();
    }, input.shutdownGraceMs);
    shutdownTimer.unref();
  };
  sigtermHandler = () => shutdown("SIGTERM");
  sigintHandler = () => shutdown("SIGINT");
  process.once("SIGTERM", sigtermHandler);
  process.once("SIGINT", sigintHandler);
}

export async function runWorkerLoop(options: {
  poll?: (input: { workerId: string; batchSize: number; concurrency: number; leaseSeconds: number; maxAttempts: number; prisma?: PrismaClient }) => Promise<number>;
  wait?: (milliseconds: number) => Promise<unknown>;
  heartbeat?: () => void;
  schedule?: () => Promise<void>;
  createPrisma?: () => PrismaClient;
  closeDatabase?: () => Promise<void>;
  startTelemetry?: () => () => void;
  onGraceExceeded?: () => void;
} = {}) {
  const environment = getWorkerRuntimeEnvironment();
  const workerId = resolveWorkerInstanceId(environment.WORKER_ID);
  const ownsDatabase = Boolean(options.closeDatabase) || (!options.poll && !options.createPrisma);
  const prisma = options.poll ? undefined : (options.createPrisma ?? getPrisma)();
  const poll = options.poll ?? ((input) => pollOutboxOnce(input.workerId, {
    batchSize: input.batchSize,
    concurrency: input.concurrency,
    leaseSeconds: input.leaseSeconds,
    maxAttempts: input.maxAttempts,
    prisma,
  }));
  const wait = options.wait ?? sleep;
  const heartbeatFile = environment.WORKER_HEARTBEAT_FILE ?? "/tmp/curve-worker-heartbeat";
  const heartbeat = options.heartbeat ?? (() => fs.writeFileSync(heartbeatFile, new Date().toISOString()));
  const schedule = options.schedule ?? (async () => { await enqueueScheduledSignals(); await enqueueReviewReminders(); });
  const stopTelemetry = ownsDatabase
    ? (options.startTelemetry ?? (() => startDbTelemetryReporter({
      role: "worker",
      intervalMs: environment.DB_TELEMETRY_INTERVAL_MS,
      samplePool: getDbPoolSnapshot,
    })))()
    : undefined;
  let lastScheduleAt = 0;
  installWorkerSignalHandlers({ workerId, shutdownGraceMs: environment.WORKER_SHUTDOWN_GRACE_MS, onGraceExceeded: options.onGraceExceeded });
  try {
    while (!stopping) {
      heartbeat();
      if (Date.now() - lastScheduleAt >= environment.WORKER_SCHEDULE_INTERVAL_MS) { lastScheduleAt = Date.now(); await schedule(); }
      if (stopping) break;
      const processed = await poll({
        workerId,
        batchSize: environment.WORKER_BATCH_SIZE,
        concurrency: environment.WORKER_CONCURRENCY,
        leaseSeconds: environment.WORKER_LEASE_SECONDS,
        maxAttempts: environment.WORKER_MAX_ATTEMPTS,
        prisma,
      });
      if (processed === 0 && !stopping) await wait(environment.WORKER_POLL_INTERVAL_MS);
    }
  } finally {
    if (shutdownTimer) clearTimeout(shutdownTimer);
    shutdownTimer = undefined;
    if (sigtermHandler) process.off("SIGTERM", sigtermHandler);
    if (sigintHandler) process.off("SIGINT", sigintHandler);
    sigtermHandler = undefined;
    sigintHandler = undefined;
    stopping = false;
    signalHandlersInstalled = false;
    stopTelemetry?.();
    if (ownsDatabase) await (options.closeDatabase ?? closeDatabase)();
  }
}

if (process.argv[1] && process.argv[1].endsWith("workers/main.ts")) {
  const workerId = resolveWorkerInstanceId(process.env.WORKER_ID);
  void runWorkerLoop({ onGraceExceeded: () => process.exit(1) }).catch((error) => {
    console.error(JSON.stringify({ event: "worker_stopped", worker_id: workerId, error: sanitizeWorkerDiagnostic(error) }));
    process.exitCode = 1;
  });
}
