import { readFileSync } from "node:fs";
import {
  getMigrationRuntimeEnvironment,
  getWebRuntimeEnvironment,
  getWorkerRuntimeEnvironment,
  requiredRuntimeKeys,
} from "../src/lib/env";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const example = readFileSync(".env.example", "utf8");
const exampleKeys = new Set(
  example
    .split(/\r?\n/)
    .map((line) => line.match(/^([A-Z][A-Z0-9_]*)=/)?.[1])
    .filter((key): key is string => Boolean(key)),
);
for (const key of [...requiredRuntimeKeys.web, ...requiredRuntimeKeys.worker, ...requiredRuntimeKeys.migration, ...requiredRuntimeKeys.demo]) {
  assert(exampleKeys.has(key), `.env.example is missing ${key}.`);
}
for (const key of ["DB_POOL_SATURATION_PERCENT", "DB_TELEMETRY_INTERVAL_MS"]) {
  assert(exampleKeys.has(key), `.env.example is missing ${key}.`);
}

getWebRuntimeEnvironment({
  NODE_ENV: "production",
  CURVE_RUNTIME_ROLE: "web",
  CURVE_DEMO_MODE: "false",
  KANBAN_PERSISTENCE_MODE: "postgres",
  NEXT_PUBLIC_APP_URL: "https://curve.example",
  NEXT_PUBLIC_SUPABASE_URL: "https://curve.supabase.co",
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "publishable-key",
  APP_ENCRYPTION_KEY: "0123456789abcdef0123456789abcdef",
  DATABASE_URL_WEB: "postgresql://curve-web:password@db.example/curve",
});
getWorkerRuntimeEnvironment({
  NODE_ENV: "production",
  CURVE_RUNTIME_ROLE: "worker",
  CURVE_DEMO_MODE: "false",
  KANBAN_PERSISTENCE_MODE: "postgres",
  DATABASE_URL_WORKER: "postgresql://curve-worker:password@db.example/curve",
});
getMigrationRuntimeEnvironment({
  NODE_ENV: "production",
  CURVE_RUNTIME_ROLE: "migration",
  DATABASE_URL_MIGRATION: "postgresql://curve-migration:password@db.example/curve",
});
getWebRuntimeEnvironment({
  NODE_ENV: "test",
  CURVE_RUNTIME_ROLE: "web",
  CURVE_DEMO_MODE: "true",
  KANBAN_PERSISTENCE_MODE: "demo",
  CURVE_DEMO_USER_ID: "u1",
  CURVE_DEMO_WORKSPACE_ID: "workspace-curve",
  CURVE_DEMO_ROLE: "admin",
});

const webManifest = readFileSync("deploy/k8s/web.yaml", "utf8");
const workerManifest = readFileSync("deploy/k8s/worker.yaml", "utf8");
const webDockerfile = readFileSync("Dockerfile", "utf8");
const workerDockerfile = readFileSync("Dockerfile.worker", "utf8");
assert(webManifest.includes("name: curve-web-runtime"), "The web deployment must use the curve-web-runtime secret.");
assert(webManifest.includes("name: CURVE_RUNTIME_ROLE, value: web"), "The web deployment must declare the web runtime role.");
assert(webManifest.includes("name: DB_POOL_SATURATION_PERCENT"), "The web deployment must declare its pool saturation threshold.");
assert(webManifest.includes("name: DB_TELEMETRY_INTERVAL_MS"), "The web deployment must declare its database telemetry interval.");
assert(!webManifest.includes("curve-worker-runtime"), "The web deployment must not mount the worker runtime secret.");
assert(workerManifest.includes("name: curve-worker-runtime"), "The worker deployment must use the curve-worker-runtime secret.");
assert(workerManifest.includes("name: CURVE_RUNTIME_ROLE, value: worker"), "The worker deployment must declare the worker runtime role.");
assert(workerManifest.includes("name: DB_POOL_SATURATION_PERCENT"), "The worker deployment must declare its pool saturation threshold.");
assert(workerManifest.includes("name: DB_TELEMETRY_INTERVAL_MS"), "The worker deployment must declare its database telemetry interval.");
assert(!workerManifest.includes("curve-web-runtime"), "The worker deployment must not mount the web runtime secret.");
assert(webDockerfile.includes("CURVE_RUNTIME_ROLE=web"), "The web image must declare the web runtime role.");
assert(workerDockerfile.includes("CURVE_RUNTIME_ROLE=worker"), "The worker image must declare the worker runtime role.");

console.log("Runtime environment contracts verified for web, worker, migration, and explicit demo modes.");
