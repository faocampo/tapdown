import os from "node:os";
import fs from "node:fs";
import { getRuntimeEnvironment } from "@/lib/env";
import { pollOutboxOnce } from "./outbox";
import { enqueueReviewReminders, enqueueScheduledSignals } from "./scheduled";

const pollIntervalMs = 1_000;
const workerId = process.env.WORKER_ID ?? `${os.hostname()}:${process.pid}`;
const heartbeatFile = process.env.WORKER_HEARTBEAT_FILE ?? "/tmp/curve-worker-heartbeat";
const scheduleIntervalMs = 60_000;
let stopping = false;
let lastScheduleAt = 0;

function sleep(milliseconds: number) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

export function requestWorkerShutdown() {
  stopping = true;
}

export async function runWorkerLoop(options: { poll?: () => Promise<number>; wait?: (milliseconds: number) => Promise<unknown> } = {}) {
  const poll = options.poll ?? (() => pollOutboxOnce(workerId));
  const wait = options.wait ?? sleep;
  getRuntimeEnvironment();
  while (!stopping) {
    fs.writeFileSync(heartbeatFile, new Date().toISOString());
    if (Date.now() - lastScheduleAt >= scheduleIntervalMs) { lastScheduleAt = Date.now(); await enqueueScheduledSignals(); await enqueueReviewReminders(); }
    const processed = await poll();
    if (processed === 0) await wait(pollIntervalMs);
  }
}

if (process.argv[1] && process.argv[1].endsWith("workers/main.ts")) {
  void runWorkerLoop().catch((error) => {
    console.error(JSON.stringify({ event: "worker_stopped", worker_id: workerId, error: error instanceof Error ? error.message : "Unknown worker error" }));
    process.exitCode = 1;
  });
}
