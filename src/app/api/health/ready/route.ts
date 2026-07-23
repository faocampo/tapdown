import { NextResponse } from "next/server";
import { getDbPoolSnapshot, getPrisma } from "@/lib/db";
import { getRuntimeEnvironment, RuntimeConfigurationError } from "@/lib/env";
import { getDbTelemetry } from "@/lib/observability";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const environment = getRuntimeEnvironment();
    if (environment.KANBAN_PERSISTENCE_MODE === "postgres") await getPrisma().$queryRaw`select 1`;
    return NextResponse.json({ status: "ready", service: "curve-web", database: environment.KANBAN_PERSISTENCE_MODE === "postgres" ? { pool: getDbPoolSnapshot(), telemetry: getDbTelemetry() } : { mode: "demo" } }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    const code = error instanceof RuntimeConfigurationError ? "CONFIGURATION_INVALID" : "DEPENDENCY_UNAVAILABLE";
    return NextResponse.json({ status: "not_ready", code }, { status: 503, headers: { "cache-control": "no-store" } });
  }
}
