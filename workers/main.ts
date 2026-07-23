import os from "node:os";
import fs from "node:fs";
import { getWorkerRuntimeEnvironment } from "@/lib/env";
import { pollOutboxOnce } from "./outbox";
import { enqueueReviewReminders, enqueueScheduledSignals } from "./scheduled";

const pollIntervalMs = 1_000;
const workerId = process.env.WORKER_ID ?? `${os.hostname()}:${process.pid}`;
const heartbeatFile = process.env.WORKER_HEARTBEAT_FILE ?? "/tmp/curve-worker-heartbeat";
const scheduleIntervalMs = 60_000;
let stopping = false;
let lastScheduleAt = 0;
let signalHandlersInstalled = false;
let sigtermHandler: (() => void) | undefined;
let sigintHandler: (() => void) | undefined;

function sleep(milliseconds: number) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

export function requestWorkerShutdown() {
  stopping = true;
}

export function installWorkerSignalHandlers() {
  if (signalHandlersInstalled) return;
  signalHandlersInstalled = true;
  const shutdown = (signal: NodeJS.Signals) => {
    console.info(JSON.stringify({ event: "worker_shutdown_requested", signal, worker_id: workerId }));
    requestWorkerShutdown();
  };
  sigtermHandler = () => shutdown("SIGTERM");
  sigintHandler = () => shutdown("SIGINT");
  process.once("SIGTERM", sigtermHandler);
  process.once("SIGINT", sigintHandler);
}

export async function runWorkerLoop(options: {
  poll?: () => Promise<number>;
  wait?: (milliseconds: number) => Promise<unknown>;
  heartbeat?: () => void;
  schedule?: () => Promise<void>;
} = {}) {
  const poll = options.poll ?? (() => pollOutboxOnce(workerId));
  const wait = options.wait ?? sleep;
  const heartbeat = options.heartbeat ?? (() => fs.writeFileSync(heartbeatFile, new Date().toISOString()));
  const schedule = options.schedule ?? (async () => { await enqueueScheduledSignals(); await enqueueReviewReminders(); });
  getWorkerRuntimeEnvironment();
  installWorkerSignalHandlers();
  try {
    while (!stopping) {
      heartbeat();
      if (Date.now() - lastScheduleAt >= scheduleIntervalMs) { lastScheduleAt = Date.now(); await schedule(); }
      const processed = await poll();
      if (processed === 0) await wait(pollIntervalMs);
    }
  } finally {
    if (sigtermHandler) process.off("SIGTERM", sigtermHandler);
    if (sigintHandler) process.off("SIGINT", sigintHandler);
    sigtermHandler = undefined;
    sigintHandler = undefined;
    stopping = false;
    signalHandlersInstalled = false;
  }
}

if (process.argv[1] && process.argv[1].endsWith("workers/main.ts")) {
  void runWorkerLoop().catch((error) => {
    console.error(JSON.stringify({ event: "worker_stopped", worker_id: workerId, error: error instanceof Error ? error.message : "Unknown worker error" }));
    process.exitCode = 1;
  });
}
