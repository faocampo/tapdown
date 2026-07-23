import { PrismaPg } from "@prisma/adapter-pg";
import { Pool } from "pg";
import { PrismaClient } from "@/generated/prisma/client";
import { databaseUrlForRole, getRuntimeEnvironment } from "@/lib/env";
import { queryHash, recordDbPoolError, recordDbQuery, recordPoolSnapshot } from "@/lib/observability";
import { wrapPoolClientForRls } from "@/lib/db-context";
import { DatabaseLifecycle } from "@/lib/db-lifecycle";

declare global {
  var __curveDatabaseLifecycle: DatabaseLifecycle<PrismaClient, Pool> | undefined;
}

function databaseLifecycle() {
  return globalThis.__curveDatabaseLifecycle ??= new DatabaseLifecycle<PrismaClient, Pool>();
}

export function hasPostgresConfiguration() {
  const role = (process.env.CURVE_RUNTIME_ROLE ?? "web").toUpperCase();
  return Boolean(process.env[`DATABASE_URL_${role}`] ?? process.env.DATABASE_URL);
}

export function getPrisma() {
  return databaseLifecycle().getOrCreate(() => {
    const environment = getRuntimeEnvironment();
    const connectionString = databaseUrlForRole(environment);
    if (!connectionString) throw new Error(`DATABASE_URL_${environment.CURVE_RUNTIME_ROLE.toUpperCase()} is required for Postgres persistence.`);
    const pool = new Pool({
      connectionString,
      max: environment.DB_POOL_MAX,
      idleTimeoutMillis: environment.DB_POOL_IDLE_TIMEOUT_MS,
      connectionTimeoutMillis: environment.DB_POOL_CONNECTION_TIMEOUT_MS,
      application_name: `curve-${environment.CURVE_RUNTIME_ROLE}`,
    });
    const samplePool = () => recordPoolSnapshot(
      { total: pool.totalCount, idle: pool.idleCount, waiting: pool.waitingCount, max: pool.options.max ?? environment.DB_POOL_MAX },
      { saturationThresholdPercent: environment.DB_POOL_SATURATION_PERCENT },
    );
    pool.on("error", recordDbPoolError);
    pool.on("connect", samplePool);
    pool.on("connect", (client) => wrapPoolClientForRls(client));
    pool.on("acquire", samplePool);
    pool.on("release", samplePool);
    pool.on("remove", samplePool);
    const client = new PrismaClient({
      adapter: new PrismaPg(pool, { onPoolError: recordDbPoolError, onConnectionError: recordDbPoolError }),
      log: [{ emit: "event", level: "query" }, { emit: "event", level: "error" }, { emit: "event", level: "warn" }],
      transactionOptions: { maxWait: environment.DB_TRANSACTION_MAX_WAIT_MS, timeout: environment.DB_TRANSACTION_TIMEOUT_MS },
    });
    client.$on("query", (event) => recordDbQuery(event.duration, environment.DB_SLOW_QUERY_MS, queryHash(event.query)));
    client.$on("error", (event) => recordDbPoolError(new Error(event.message)));
    samplePool();
    return { client, pool };
  }).client;
}

export function getDbPoolSnapshot() {
  const resources = databaseLifecycle().current();
  if (!resources) return null;
  const { pool } = resources;
  const environment = getRuntimeEnvironment();
  const snapshot = { total: pool.totalCount, idle: pool.idleCount, waiting: pool.waitingCount, max: pool.options.max ?? environment.DB_POOL_MAX };
  recordPoolSnapshot(snapshot, { saturationThresholdPercent: environment.DB_POOL_SATURATION_PERCENT });
  return snapshot;
}

export function closeDatabase() {
  return databaseLifecycle().close();
}
