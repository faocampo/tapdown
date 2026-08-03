import { getDbPoolSnapshot } from "@/lib/db";
import { getWebRuntimeEnvironment } from "@/lib/env";
import { startDbTelemetryReporter } from "@/lib/observability";

export function startWebDatabaseTelemetry() {
  const environment = getWebRuntimeEnvironment();
  if (environment.KANBAN_PERSISTENCE_MODE !== "postgres") return;
  startDbTelemetryReporter({
    role: "web",
    intervalMs: environment.DB_TELEMETRY_INTERVAL_MS,
    samplePool: getDbPoolSnapshot,
  });
}
