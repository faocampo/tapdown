import { z } from "zod";

const optionalString = z.preprocess((value) => value === "" ? undefined : value, z.string().trim().min(1).optional());
const optionalUrl = z.preprocess((value) => value === "" ? undefined : value, z.string().url().optional());
const optionalUuid = z.preprocess((value) => value === "" ? undefined : value, z.string().uuid().optional());
const optionalWorkerId = z.preprocess(
  (value) => value === "" ? undefined : value,
  z.string().trim().regex(/^[A-Za-z0-9_.:-]{1,128}$/).optional(),
);
const optionalAbsolutePath = z.preprocess(
  (value) => value === "" ? undefined : value,
  z.string().trim().max(1_024).regex(/^\/.+/).optional(),
);

export const runtimeRoles = ["web", "worker", "migration"] as const;
export type RuntimeRole = (typeof runtimeRoles)[number];

const runtimeEnvironmentSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  CURVE_RUNTIME_ROLE: z.enum(runtimeRoles).default("web"),
  CURVE_DEMO_MODE: z.enum(["true", "false"]).default("false").transform((value) => value === "true"),
  CURVE_DEMO_USER_ID: optionalString,
  CURVE_DEMO_WORKSPACE_ID: optionalString,
  CURVE_DEMO_ROLE: z.preprocess((value) => value === "" ? undefined : value, z.enum(["member", "manager", "admin"]).optional()),
  KANBAN_PERSISTENCE_MODE: z.enum(["demo", "postgres"]).default("demo"),
  NEXT_PUBLIC_SUPABASE_URL: optionalUrl,
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: optionalString,
  DATABASE_URL: optionalString,
  DATABASE_URL_WEB: optionalString,
  DATABASE_URL_WORKER: optionalString,
  DATABASE_URL_MIGRATION: optionalString,
  DIRECT_URL: optionalString,
  APP_ENCRYPTION_KEY: optionalString,
  NEXT_PUBLIC_APP_URL: optionalUrl,
  ALLOWED_GOOGLE_DOMAIN: optionalString,
  GITLAB_WEBHOOK_SECRET: optionalString,
  GITLAB_WEBHOOK_WORKSPACE_ID: optionalUuid,
  SLACK_SIGNING_SECRET: optionalString,
  SLACK_WEBHOOK_WORKSPACE_ID: optionalUuid,
  SLACK_BOT_TOKEN: optionalString,
  OPENAI_API_KEY: optionalString,
  CURVE_AGENT_EXECUTABLE: optionalString,
  CURVE_AGENT_ALLOWED_ROOT: optionalString,
  CURVE_AGENT_ARTIFACT_ROOT: optionalString,
  WORKER_ID: optionalWorkerId,
  WORKER_HEARTBEAT_FILE: optionalAbsolutePath,
  WORKER_POLL_INTERVAL_MS: z.coerce.number().int().min(100).max(30_000).default(1_000),
  WORKER_BATCH_SIZE: z.coerce.number().int().min(1).max(500).default(50),
  WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(50).default(5),
  WORKER_LEASE_SECONDS: z.coerce.number().int().min(5).max(900).default(60),
  WORKER_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(100).default(8),
  WORKER_SHUTDOWN_GRACE_MS: z.coerce.number().int().min(1_000).max(300_000).default(30_000),
  WORKER_SCHEDULE_INTERVAL_MS: z.coerce.number().int().min(1_000).max(3_600_000).default(60_000),
  DB_POOL_MAX: z.coerce.number().int().min(1).max(100).default(10),
  DB_POOL_IDLE_TIMEOUT_MS: z.coerce.number().int().min(0).max(300_000).default(10_000),
  DB_POOL_CONNECTION_TIMEOUT_MS: z.coerce.number().int().min(100).max(60_000).default(5_000),
  DB_POOL_SATURATION_PERCENT: z.coerce.number().int().min(50).max(100).default(90),
  DB_TELEMETRY_INTERVAL_MS: z.coerce.number().int().min(1_000).max(3_600_000).default(60_000),
  DB_TRANSACTION_MAX_WAIT_MS: z.coerce.number().int().min(100).max(60_000).default(2_000),
  DB_TRANSACTION_TIMEOUT_MS: z.coerce.number().int().min(100).max(120_000).default(5_000),
  DB_TRANSACTION_RETRY_LIMIT: z.coerce.number().int().min(0).max(5).default(2),
  DB_SLOW_QUERY_MS: z.coerce.number().int().min(1).max(60_000).default(250),
  OBSERVABILITY_SLOW_REQUEST_MS: z.coerce.number().int().min(1).max(120_000).default(500),
  CURVE_USER_REQUESTS_PER_MINUTE: z.coerce.number().int().min(1).max(100_000).default(600),
  CURVE_WORKSPACE_REQUESTS_PER_MINUTE: z.coerce.number().int().min(1).max(1_000_000).default(6_000),
  CURVE_INTEGRATION_REQUESTS_PER_MINUTE: z.coerce.number().int().min(1).max(100_000).default(1_200),
});

export type RuntimeEnvironment = z.infer<typeof runtimeEnvironmentSchema>;

export const requiredRuntimeKeys = {
  web: ["NEXT_PUBLIC_APP_URL", "NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "APP_ENCRYPTION_KEY", "DATABASE_URL_WEB"],
  worker: ["DATABASE_URL_WORKER"],
  migration: ["DATABASE_URL_MIGRATION"],
  demo: ["CURVE_DEMO_USER_ID", "CURVE_DEMO_WORKSPACE_ID", "CURVE_DEMO_ROLE"],
} as const;

const forbiddenProductionKeys: Record<RuntimeRole, readonly string[]> = {
  web: [
    "DATABASE_URL",
    "DATABASE_URL_WORKER",
    "DATABASE_URL_MIGRATION",
    "DIRECT_URL",
    "SUPABASE_SERVICE_ROLE_KEY",
    "SLACK_BOT_TOKEN",
    "OPENAI_API_KEY",
  ],
  worker: [
    "DATABASE_URL",
    "DATABASE_URL_WEB",
    "DATABASE_URL_MIGRATION",
    "DIRECT_URL",
    "NEXT_PUBLIC_APP_URL",
    "NEXT_PUBLIC_SUPABASE_URL",
    "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
    "APP_ENCRYPTION_KEY",
    "SUPABASE_SERVICE_ROLE_KEY",
    "GITLAB_WEBHOOK_SECRET",
    "GITLAB_WEBHOOK_WORKSPACE_ID",
    "SLACK_SIGNING_SECRET",
    "SLACK_WEBHOOK_WORKSPACE_ID",
  ],
  migration: [
    "DATABASE_URL",
    "DATABASE_URL_WEB",
    "DATABASE_URL_WORKER",
    "NEXT_PUBLIC_APP_URL",
    "NEXT_PUBLIC_SUPABASE_URL",
    "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
    "APP_ENCRYPTION_KEY",
    "GITLAB_WEBHOOK_SECRET",
    "GITLAB_WEBHOOK_WORKSPACE_ID",
    "SLACK_SIGNING_SECRET",
    "SLACK_WEBHOOK_WORKSPACE_ID",
    "SLACK_BOT_TOKEN",
    "OPENAI_API_KEY",
  ],
};

export class RuntimeConfigurationError extends Error {
  readonly code = "CONFIGURATION_INVALID";
  readonly issues: string[];

  constructor(issues: string[]) {
    super("The application runtime configuration is invalid.");
    this.name = "RuntimeConfigurationError";
    this.issues = [...new Set(issues)].sort();
  }
}

function issuePaths(error: z.ZodError) {
  return error.issues.map((issue) => issue.path.join(".") || "environment");
}

function databaseIssue(value: string | undefined, key: string, leastPrivilege: boolean) {
  if (!value) return key;
  try {
    const username = decodeURIComponent(new URL(value).username).toLowerCase();
    if (leastPrivilege && ["postgres", "supabase_admin", "supabase_storage_admin"].includes(username)) return `${key}_LEAST_PRIVILEGE`;
  } catch {
    return `${key}_FORMAT`;
  }
  return null;
}

function validateRuntime(environment: RuntimeEnvironment, expectedRole: RuntimeRole, source: NodeJS.ProcessEnv) {
  const issues: string[] = [];
  if (environment.CURVE_RUNTIME_ROLE !== expectedRole) issues.push(`CURVE_RUNTIME_ROLE=${expectedRole}`);
  if (environment.NODE_ENV === "production" && environment.CURVE_DEMO_MODE) issues.push("CURVE_DEMO_MODE=false");
  if (environment.NODE_ENV === "production") {
    for (const key of forbiddenProductionKeys[expectedRole]) {
      if (source[key]?.trim()) issues.push(`${key}_NOT_ALLOWED_FOR_${expectedRole.toUpperCase()}`);
    }
  }

  if (expectedRole === "migration") {
    const migrationUrl = environment.DATABASE_URL_MIGRATION ?? environment.DIRECT_URL;
    const issue = databaseIssue(migrationUrl, "DATABASE_URL_MIGRATION", false);
    if (issue) issues.push(issue);
    return issues;
  }

  if (expectedRole === "worker") {
    if (environment.CURVE_DEMO_MODE) issues.push("CURVE_DEMO_MODE=false");
    if (environment.KANBAN_PERSISTENCE_MODE !== "postgres") issues.push("KANBAN_PERSISTENCE_MODE=postgres");
    if (environment.WORKER_LEASE_SECONDS * 1_000 <= environment.WORKER_SHUTDOWN_GRACE_MS) {
      issues.push("WORKER_LEASE_SECONDS_GT_WORKER_SHUTDOWN_GRACE_MS");
    }
    const selected = environment.DATABASE_URL_WORKER ?? (environment.NODE_ENV === "production" ? undefined : environment.DATABASE_URL);
    const issue = databaseIssue(selected, "DATABASE_URL_WORKER", true);
    if (issue) issues.push(issue);
  }

  if (expectedRole === "web" && environment.CURVE_DEMO_MODE) {
    if (environment.KANBAN_PERSISTENCE_MODE !== "demo") issues.push("KANBAN_PERSISTENCE_MODE=demo");
    for (const key of requiredRuntimeKeys.demo) if (!environment[key]) issues.push(key);
  }

  if (expectedRole === "web" && !environment.CURVE_DEMO_MODE) {
    if (environment.KANBAN_PERSISTENCE_MODE !== "postgres") issues.push("KANBAN_PERSISTENCE_MODE=postgres");
    for (const key of requiredRuntimeKeys.web.slice(0, 4)) if (!environment[key]) issues.push(key);
    if (environment.APP_ENCRYPTION_KEY && environment.APP_ENCRYPTION_KEY.length < 32) issues.push("APP_ENCRYPTION_KEY_LENGTH");
    const selected = environment.DATABASE_URL_WEB ?? (environment.NODE_ENV === "production" ? undefined : environment.DATABASE_URL);
    const issue = databaseIssue(selected, "DATABASE_URL_WEB", true);
    if (issue) issues.push(issue);
  }

  const agentConfiguration = [environment.CURVE_AGENT_EXECUTABLE, environment.CURVE_AGENT_ALLOWED_ROOT, environment.CURVE_AGENT_ARTIFACT_ROOT];
  if (agentConfiguration.some(Boolean) && !agentConfiguration.every(Boolean)) issues.push("CURVE_AGENT_EXECUTABLE/CURVE_AGENT_ALLOWED_ROOT/CURVE_AGENT_ARTIFACT_ROOT");
  if (expectedRole !== "worker" && agentConfiguration.some(Boolean)) issues.push("CURVE_AGENT_CONFIGURATION_WORKER_ONLY");
  if (expectedRole === "web" && !environment.CURVE_DEMO_MODE) {
    if (Boolean(environment.GITLAB_WEBHOOK_SECRET) !== Boolean(environment.GITLAB_WEBHOOK_WORKSPACE_ID)) issues.push("GITLAB_WEBHOOK_SECRET/GITLAB_WEBHOOK_WORKSPACE_ID");
    if (Boolean(environment.SLACK_SIGNING_SECRET) !== Boolean(environment.SLACK_WEBHOOK_WORKSPACE_ID)) issues.push("SLACK_SIGNING_SECRET/SLACK_WEBHOOK_WORKSPACE_ID");
  }
  return issues;
}

function parseRuntimeEnvironment(source: NodeJS.ProcessEnv, expectedRole: RuntimeRole) {
  const parsed = runtimeEnvironmentSchema.safeParse({ ...source, CURVE_RUNTIME_ROLE: source.CURVE_RUNTIME_ROLE ?? expectedRole });
  if (!parsed.success) throw new RuntimeConfigurationError(issuePaths(parsed.error));
  const issues = validateRuntime(parsed.data, expectedRole, source);
  if (issues.length > 0) throw new RuntimeConfigurationError(issues);
  return parsed.data;
}

export function getWebRuntimeEnvironment(source: NodeJS.ProcessEnv = process.env) {
  return parseRuntimeEnvironment(source, "web");
}

export function getWorkerRuntimeEnvironment(source: NodeJS.ProcessEnv = process.env) {
  return parseRuntimeEnvironment(source, "worker");
}

export function getMigrationRuntimeEnvironment(source: NodeJS.ProcessEnv = process.env) {
  return parseRuntimeEnvironment(source, "migration");
}

export function getRuntimeEnvironment(source: NodeJS.ProcessEnv = process.env): RuntimeEnvironment {
  const role = runtimeEnvironmentSchema.shape.CURVE_RUNTIME_ROLE.safeParse(source.CURVE_RUNTIME_ROLE ?? "web");
  if (!role.success) throw new RuntimeConfigurationError(["CURVE_RUNTIME_ROLE"]);
  return parseRuntimeEnvironment(source, role.data);
}

export function databaseUrlForRole(environment: RuntimeEnvironment) {
  if (environment.CURVE_RUNTIME_ROLE === "migration") return environment.DATABASE_URL_MIGRATION ?? environment.DIRECT_URL;
  const roleUrl = environment.CURVE_RUNTIME_ROLE === "web" ? environment.DATABASE_URL_WEB : environment.DATABASE_URL_WORKER;
  return roleUrl ?? (environment.NODE_ENV === "production" ? undefined : environment.DATABASE_URL);
}

export function isExplicitDemoMode(source: NodeJS.ProcessEnv = process.env) {
  return getWebRuntimeEnvironment(source).CURVE_DEMO_MODE;
}
