import { z } from "zod";

const optionalString = z.preprocess((value) => value === "" ? undefined : value, z.string().trim().min(1).optional());
const optionalUrl = z.preprocess((value) => value === "" ? undefined : value, z.string().url().optional());
const optionalUuid = z.preprocess((value) => value === "" ? undefined : value, z.string().uuid().optional());

const runtimeEnvironmentSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  CURVE_RUNTIME_ROLE: z.enum(["web", "worker", "migration"]).default("web"),
  CURVE_DEMO_MODE: z.enum(["true", "false"]).default("false").transform((value) => value === "true"),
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
  GITLAB_WEBHOOK_WORKSPACE_ID: optionalUuid,
  SLACK_WEBHOOK_WORKSPACE_ID: optionalUuid,
  CURVE_AGENT_EXECUTABLE: optionalString,
  CURVE_AGENT_ALLOWED_ROOT: optionalString,
  CURVE_AGENT_ARTIFACT_ROOT: optionalString,
  DB_POOL_MAX: z.coerce.number().int().min(1).max(100).default(10),
  DB_POOL_IDLE_TIMEOUT_MS: z.coerce.number().int().min(0).max(300_000).default(10_000),
  DB_POOL_CONNECTION_TIMEOUT_MS: z.coerce.number().int().min(100).max(60_000).default(5_000),
  DB_TRANSACTION_MAX_WAIT_MS: z.coerce.number().int().min(100).max(60_000).default(2_000),
  DB_TRANSACTION_TIMEOUT_MS: z.coerce.number().int().min(100).max(120_000).default(5_000),
  DB_TRANSACTION_RETRY_LIMIT: z.coerce.number().int().min(0).max(5).default(2),
  DB_SLOW_QUERY_MS: z.coerce.number().int().min(1).max(60_000).default(250),
  OBSERVABILITY_SLOW_REQUEST_MS: z.coerce.number().int().min(1).max(120_000).default(500),
});

export type RuntimeEnvironment = z.infer<typeof runtimeEnvironmentSchema>;

export class RuntimeConfigurationError extends Error {
  readonly code = "CONFIGURATION_INVALID";
  readonly issues: string[];

  constructor(issues: string[]) {
    super("The application runtime configuration is invalid.");
    this.name = "RuntimeConfigurationError";
    this.issues = issues;
  }
}

function issuePaths(error: z.ZodError) {
  return error.issues.map((issue) => issue.path.join(".") || "environment");
}

export function getRuntimeEnvironment(source: NodeJS.ProcessEnv = process.env): RuntimeEnvironment {
  const parsed = runtimeEnvironmentSchema.safeParse(source);
  if (!parsed.success) throw new RuntimeConfigurationError(issuePaths(parsed.error));

  const environment = parsed.data;
  const issues: string[] = [];
  const supabaseConfigured = Boolean(environment.NEXT_PUBLIC_SUPABASE_URL && environment.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY);

  if (environment.NODE_ENV === "production" && environment.CURVE_DEMO_MODE) issues.push("CURVE_DEMO_MODE");
  if (environment.NODE_ENV === "production" && environment.KANBAN_PERSISTENCE_MODE !== "postgres") issues.push("KANBAN_PERSISTENCE_MODE=postgres");
  if (environment.NODE_ENV === "production" && !supabaseConfigured) issues.push("NEXT_PUBLIC_SUPABASE_URL/NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY");
  if (environment.NODE_ENV === "production" && !environment.APP_ENCRYPTION_KEY) issues.push("APP_ENCRYPTION_KEY");
  const selectedDatabaseUrl = databaseUrlForRole(environment);
  const roleDatabaseUrl = environment[`DATABASE_URL_${environment.CURVE_RUNTIME_ROLE.toUpperCase()}` as "DATABASE_URL_WEB" | "DATABASE_URL_WORKER" | "DATABASE_URL_MIGRATION"];
  if (environment.KANBAN_PERSISTENCE_MODE === "postgres" && !selectedDatabaseUrl) issues.push(`DATABASE_URL_${environment.CURVE_RUNTIME_ROLE.toUpperCase()}`);
  if (environment.NODE_ENV === "production" && environment.KANBAN_PERSISTENCE_MODE === "postgres" && !roleDatabaseUrl) issues.push(`DATABASE_URL_${environment.CURVE_RUNTIME_ROLE.toUpperCase()}`);
  if (environment.NODE_ENV === "production" && roleDatabaseUrl) {
    try {
      const username = decodeURIComponent(new URL(roleDatabaseUrl).username).toLowerCase();
      if (["postgres", "supabase_admin", "supabase_storage_admin"].includes(username)) issues.push(`DATABASE_URL_${environment.CURVE_RUNTIME_ROLE.toUpperCase()}_LEAST_PRIVILEGE`);
    } catch { issues.push(`DATABASE_URL_${environment.CURVE_RUNTIME_ROLE.toUpperCase()}_FORMAT`); }
  }
  const agentConfiguration = [environment.CURVE_AGENT_EXECUTABLE, environment.CURVE_AGENT_ALLOWED_ROOT, environment.CURVE_AGENT_ARTIFACT_ROOT];
  if (agentConfiguration.some(Boolean) && !agentConfiguration.every(Boolean)) issues.push("CURVE_AGENT_EXECUTABLE/CURVE_AGENT_ALLOWED_ROOT/CURVE_AGENT_ARTIFACT_ROOT");

  if (issues.length > 0) throw new RuntimeConfigurationError(issues);
  return environment;
}

export function databaseUrlForRole(environment: RuntimeEnvironment) {
  return environment[`DATABASE_URL_${environment.CURVE_RUNTIME_ROLE.toUpperCase()}` as "DATABASE_URL_WEB" | "DATABASE_URL_WORKER" | "DATABASE_URL_MIGRATION"] ?? environment.DATABASE_URL;
}

export function isExplicitDemoMode(source: NodeJS.ProcessEnv = process.env) {
  return getRuntimeEnvironment(source).CURVE_DEMO_MODE;
}
