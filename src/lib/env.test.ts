import { describe, expect, it } from "vitest";
import {
  getMigrationRuntimeEnvironment,
  getRuntimeEnvironment,
  getWebRuntimeEnvironment,
  getWorkerRuntimeEnvironment,
  RuntimeConfigurationError,
} from "./env";

const validProductionWeb: NodeJS.ProcessEnv = {
  NODE_ENV: "production",
  CURVE_RUNTIME_ROLE: "web",
  CURVE_DEMO_MODE: "false",
  KANBAN_PERSISTENCE_MODE: "postgres",
  NEXT_PUBLIC_APP_URL: "https://curve.example",
  NEXT_PUBLIC_SUPABASE_URL: "https://curve.supabase.co",
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "publishable-key",
  DATABASE_URL_WEB: "postgresql://curve-web:password@db.example/curve",
  APP_ENCRYPTION_KEY: "0123456789abcdef0123456789abcdef",
};

const validProductionWorker: NodeJS.ProcessEnv = {
  NODE_ENV: "production",
  CURVE_RUNTIME_ROLE: "worker",
  CURVE_DEMO_MODE: "false",
  KANBAN_PERSISTENCE_MODE: "postgres",
  DATABASE_URL_WORKER: "postgresql://curve-worker:password@db.example/curve",
};

describe("workload runtime environment", () => {
  it("validates independent web, worker, and migration production contracts", () => {
    expect(getWebRuntimeEnvironment(validProductionWeb).CURVE_RUNTIME_ROLE).toBe("web");
    expect(getWorkerRuntimeEnvironment(validProductionWorker).CURVE_RUNTIME_ROLE).toBe("worker");
    expect(getMigrationRuntimeEnvironment({
      NODE_ENV: "production",
      CURVE_RUNTIME_ROLE: "migration",
      DATABASE_URL_MIGRATION: "postgresql://curve-migration:password@db.example/curve",
    }).CURVE_RUNTIME_ROLE).toBe("migration");
  });

  it("rejects web production without authentication, application, encryption, or database configuration", () => {
    for (const key of ["NEXT_PUBLIC_APP_URL", "NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "APP_ENCRYPTION_KEY", "DATABASE_URL_WEB"]) {
      expect(() => getWebRuntimeEnvironment({ ...validProductionWeb, [key]: undefined })).toThrowError(RuntimeConfigurationError);
    }
  });

  it("rejects production demo mode and implicit demo persistence", () => {
    expect(() => getWebRuntimeEnvironment({ ...validProductionWeb, CURVE_DEMO_MODE: "true", KANBAN_PERSISTENCE_MODE: "demo" })).toThrowError(RuntimeConfigurationError);
    expect(() => getWebRuntimeEnvironment({ ...validProductionWeb, KANBAN_PERSISTENCE_MODE: "demo" })).toThrowError(RuntimeConfigurationError);
    expect(() => getWebRuntimeEnvironment({ ...validProductionWeb, KANBAN_PERSISTENCE_MODE: undefined })).toThrowError(RuntimeConfigurationError);
  });

  it("requires explicit fixture identity for local demo mode", () => {
    const demo: NodeJS.ProcessEnv = {
      NODE_ENV: "test",
      CURVE_DEMO_MODE: "true",
      KANBAN_PERSISTENCE_MODE: "demo",
      CURVE_DEMO_USER_ID: "demo-user",
      CURVE_DEMO_WORKSPACE_ID: "workspace-curve",
      CURVE_DEMO_ROLE: "admin",
    };
    expect(getWebRuntimeEnvironment(demo).CURVE_DEMO_USER_ID).toBe("demo-user");
    expect(() => getWebRuntimeEnvironment({ ...demo, CURVE_DEMO_USER_ID: undefined })).toThrowError(RuntimeConfigurationError);
  });

  it("requires role-specific least-privileged runtime database URLs in production", () => {
    expect(() => getWebRuntimeEnvironment({ ...validProductionWeb, DATABASE_URL_WEB: "postgresql://postgres:password@db.example/curve" })).toThrowError(RuntimeConfigurationError);
    expect(() => getWorkerRuntimeEnvironment({ ...validProductionWorker, DATABASE_URL_WORKER: undefined })).toThrowError(RuntimeConfigurationError);
    expect(() => getWorkerRuntimeEnvironment({ ...validProductionWorker, DATABASE_URL_WORKER: "postgresql://supabase_admin:password@db.example/curve" })).toThrowError(RuntimeConfigurationError);
  });

  it("keeps migration credentials independent from web and worker credentials", () => {
    expect(() => getMigrationRuntimeEnvironment({ NODE_ENV: "production", CURVE_RUNTIME_ROLE: "migration", DATABASE_URL_WEB: validProductionWeb.DATABASE_URL_WEB })).toThrowError(RuntimeConfigurationError);
    expect(getMigrationRuntimeEnvironment({ NODE_ENV: "production", CURVE_RUNTIME_ROLE: "migration", DIRECT_URL: "postgresql://postgres:password@db.example/curve" }).DIRECT_URL).toContain("postgresql://");
  });

  it("rejects credentials owned by another production workload", () => {
    expect(() => getWebRuntimeEnvironment({
      ...validProductionWeb,
      DATABASE_URL_WORKER: validProductionWorker.DATABASE_URL_WORKER,
    })).toThrowError(RuntimeConfigurationError);
    expect(() => getWebRuntimeEnvironment({
      ...validProductionWeb,
      SUPABASE_SERVICE_ROLE_KEY: "service-role-secret",
    })).toThrowError(RuntimeConfigurationError);
    expect(() => getWorkerRuntimeEnvironment({
      ...validProductionWorker,
      NEXT_PUBLIC_SUPABASE_URL: validProductionWeb.NEXT_PUBLIC_SUPABASE_URL,
    })).toThrowError(RuntimeConfigurationError);
    expect(() => getMigrationRuntimeEnvironment({
      NODE_ENV: "production",
      CURVE_RUNTIME_ROLE: "migration",
      DATABASE_URL_MIGRATION: "postgresql://curve-migration:password@db.example/curve",
      OPENAI_API_KEY: "provider-secret",
    })).toThrowError(RuntimeConfigurationError);
  });

  it("rejects runtime-role confusion and worker-only agent configuration on web", () => {
    expect(() => getWebRuntimeEnvironment({ ...validProductionWeb, CURVE_RUNTIME_ROLE: "worker" })).toThrowError(RuntimeConfigurationError);
    expect(() => getWebRuntimeEnvironment({
      ...validProductionWeb,
      CURVE_AGENT_EXECUTABLE: "/usr/local/bin/agent",
      CURVE_AGENT_ALLOWED_ROOT: "/work",
      CURVE_AGENT_ARTIFACT_ROOT: "/artifacts",
    })).toThrowError(RuntimeConfigurationError);
    expect(() => getWorkerRuntimeEnvironment({ ...validProductionWorker, CURVE_AGENT_EXECUTABLE: "/usr/local/bin/agent" })).toThrowError(RuntimeConfigurationError);
  });

  it("requires complete web webhook verification pairs", () => {
    expect(() => getWebRuntimeEnvironment({ ...validProductionWeb, SLACK_SIGNING_SECRET: "secret" })).toThrowError(RuntimeConfigurationError);
    expect(() => getWebRuntimeEnvironment({ ...validProductionWeb, GITLAB_WEBHOOK_WORKSPACE_ID: "00000000-0000-4000-8000-000000000001" })).toThrowError(RuntimeConfigurationError);
  });

  it("bounds connection and transaction configuration", () => {
    expect(() => getRuntimeEnvironment({ ...validProductionWeb, DB_POOL_MAX: "101" })).toThrowError(RuntimeConfigurationError);
    expect(() => getRuntimeEnvironment({ ...validProductionWeb, DB_POOL_SATURATION_PERCENT: "49" })).toThrowError(RuntimeConfigurationError);
    expect(() => getRuntimeEnvironment({ ...validProductionWeb, DB_TELEMETRY_INTERVAL_MS: "999" })).toThrowError(RuntimeConfigurationError);
    expect(() => getRuntimeEnvironment({ ...validProductionWeb, DB_TRANSACTION_TIMEOUT_MS: "99" })).toThrowError(RuntimeConfigurationError);
  });

  it("validates bounded worker execution and lease-drain configuration", () => {
    const environment = getWorkerRuntimeEnvironment({
      ...validProductionWorker,
      WORKER_ID: "curve-worker.pod-1:42",
      WORKER_HEARTBEAT_FILE: "/tmp/curve-worker-heartbeat",
      WORKER_BATCH_SIZE: "25",
      WORKER_CONCURRENCY: "4",
      WORKER_LEASE_SECONDS: "60",
      WORKER_SHUTDOWN_GRACE_MS: "30000",
    });
    expect(environment).toMatchObject({
      WORKER_ID: "curve-worker.pod-1:42",
      WORKER_BATCH_SIZE: 25,
      WORKER_CONCURRENCY: 4,
      WORKER_LEASE_SECONDS: 60,
      WORKER_SHUTDOWN_GRACE_MS: 30_000,
      WORKER_MAX_ATTEMPTS: 8,
    });
    expect(() => getWorkerRuntimeEnvironment({ ...validProductionWorker, WORKER_ID: "bad worker id" })).toThrowError(RuntimeConfigurationError);
    expect(() => getWorkerRuntimeEnvironment({ ...validProductionWorker, WORKER_CONCURRENCY: "0" })).toThrowError(RuntimeConfigurationError);
    expect(() => getWorkerRuntimeEnvironment({ ...validProductionWorker, WORKER_POLL_INTERVAL_MS: "30001" })).toThrowError(RuntimeConfigurationError);
    expect(() => getWorkerRuntimeEnvironment({
      ...validProductionWorker,
      WORKER_LEASE_SECONDS: "30",
      WORKER_SHUTDOWN_GRACE_MS: "30000",
    })).toThrowError(expect.objectContaining({ issues: expect.arrayContaining(["WORKER_LEASE_SECONDS_GT_WORKER_SHUTDOWN_GRACE_MS"]) }));
  });

  it("reports only configuration field names and never secret values", () => {
    const secret = "secret-never-leak";
    try {
      getWebRuntimeEnvironment({ ...validProductionWeb, APP_ENCRYPTION_KEY: secret });
      throw new Error("Expected validation to fail.");
    } catch (error) {
      expect(error).toBeInstanceOf(RuntimeConfigurationError);
      expect(JSON.stringify(error)).not.toContain(secret);
      expect((error as RuntimeConfigurationError).issues).toContain("APP_ENCRYPTION_KEY_LENGTH");
    }
  });
});
