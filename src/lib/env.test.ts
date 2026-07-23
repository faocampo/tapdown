import { describe, expect, it } from "vitest";
import { getRuntimeEnvironment, RuntimeConfigurationError } from "./env";

const validProduction: NodeJS.ProcessEnv = {
  NODE_ENV: "production",
  CURVE_DEMO_MODE: "false",
  KANBAN_PERSISTENCE_MODE: "postgres",
  NEXT_PUBLIC_SUPABASE_URL: "https://curve.supabase.co",
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "publishable-key",
  DATABASE_URL: "postgresql://curve-runtime:password@db.example/curve",
  DATABASE_URL_WEB: "postgresql://curve-web:password@db.example/curve",
  APP_ENCRYPTION_KEY: "a-32-byte-key-managed-by-kms",
};

describe("runtime environment", () => {
  it("rejects production without Supabase authentication configuration", () => {
    expect(() => getRuntimeEnvironment({ ...validProduction, NEXT_PUBLIC_SUPABASE_URL: undefined })).toThrowError(RuntimeConfigurationError);
  });

  it("rejects production demo mode", () => {
    expect(() => getRuntimeEnvironment({ ...validProduction, CURVE_DEMO_MODE: "true" })).toThrowError(RuntimeConfigurationError);
  });

  it("rejects production when persistence mode is omitted or set to demo", () => {
    expect(() => getRuntimeEnvironment({ ...validProduction, KANBAN_PERSISTENCE_MODE: "demo" })).toThrowError(RuntimeConfigurationError);
    expect(() => getRuntimeEnvironment({ ...validProduction, KANBAN_PERSISTENCE_MODE: undefined })).toThrowError(RuntimeConfigurationError);
  });

  it("requires a database URL for Postgres persistence", () => {
    expect(() => getRuntimeEnvironment({ ...validProduction, DATABASE_URL: undefined, DATABASE_URL_WEB: undefined })).toThrowError(RuntimeConfigurationError);
  });

  it("requires a role-specific least-privileged database URL in production", () => {
    expect(() => getRuntimeEnvironment({ ...validProduction, DATABASE_URL_WEB: undefined })).toThrowError(RuntimeConfigurationError);
    expect(() => getRuntimeEnvironment({ ...validProduction, DATABASE_URL_WEB: "postgresql://postgres:password@db.example/curve" })).toThrowError(RuntimeConfigurationError);
  });

  it("allows explicit demo mode in test", () => {
    const environment = getRuntimeEnvironment({ NODE_ENV: "test", CURVE_DEMO_MODE: "true", KANBAN_PERSISTENCE_MODE: "demo" });
    expect(environment.CURVE_DEMO_MODE).toBe(true);
    expect(environment.DB_POOL_MAX).toBe(10);
    expect(environment.DB_TRANSACTION_RETRY_LIMIT).toBe(2);
  });

  it("bounds connection-pool configuration", () => {
    expect(() => getRuntimeEnvironment({ NODE_ENV: "test", DB_POOL_MAX: "101" })).toThrowError(RuntimeConfigurationError);
    expect(() => getRuntimeEnvironment({ NODE_ENV: "test", DB_TRANSACTION_TIMEOUT_MS: "99" })).toThrowError(RuntimeConfigurationError);
  });

  it("requires the complete worker agent boundary when configured", () => {
    expect(() => getRuntimeEnvironment({ ...validProduction, CURVE_AGENT_EXECUTABLE: "/usr/local/bin/agent" })).toThrowError(RuntimeConfigurationError);
  });
});
