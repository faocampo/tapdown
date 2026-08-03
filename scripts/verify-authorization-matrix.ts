import { readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";

type MatrixRow = {
  operation: string;
  authentication: string;
  scope: string;
  roles: string;
  mutationControl: string;
  denial: string;
};

const ROOTS = ["src/app/api", "src/app/auth"];
const MCP_POLICIES: Record<string, Omit<MatrixRow, "operation">> = {
  search_work: { authentication: "Bearer + work:read", scope: "workspace/team query", roles: "member, manager, admin", mutationControl: "read-only", denial: "FORBIDDEN" },
  get_issue: { authentication: "Bearer + work:read", scope: "workspace/team resource", roles: "member, manager, admin", mutationControl: "read-only", denial: "FORBIDDEN/NOT_FOUND" },
  list_my_work: { authentication: "Bearer + work:read", scope: "workspace/team + caller", roles: "member, manager, admin", mutationControl: "read-only", denial: "FORBIDDEN" },
  get_dashboard: { authentication: "Bearer + work:read", scope: "workspace/team query", roles: "member, manager, admin", mutationControl: "read-only", denial: "FORBIDDEN" },
  get_saved_view_scope: { authentication: "Bearer + work:read", scope: "workspace/saved-view resource", roles: "member, manager, admin", mutationControl: "read-only", denial: "FORBIDDEN/NOT_FOUND" },
  get_workflow_policy: { authentication: "Bearer + work:read", scope: "workspace/workflow", roles: "member, manager, admin", mutationControl: "read-only", denial: "FORBIDDEN/NOT_FOUND" },
  get_flow_metrics: { authentication: "Bearer + work:read", scope: "workspace/team", roles: "member, manager, admin", mutationControl: "read-only", denial: "FORBIDDEN" },
  get_kanban_review: { authentication: "Bearer + work:read", scope: "workspace/team review", roles: "member, manager, admin", mutationControl: "read-only", denial: "FORBIDDEN/NOT_FOUND" },
  get_flow_forecast: { authentication: "Bearer + work:read", scope: "workspace/team/workflow", roles: "member, manager, admin", mutationControl: "read request; bounded worker job", denial: "FORBIDDEN" },
  get_demand_capability: { authentication: "Bearer + work:read", scope: "workspace/team query", roles: "member, manager, admin", mutationControl: "read-only", denial: "FORBIDDEN" },
  get_service_network: { authentication: "Bearer + work:read", scope: "workspace/visible teams", roles: "member, manager, admin", mutationControl: "read-only", denial: "FORBIDDEN" },
  get_demand_inbox: { authentication: "Bearer + work:read", scope: "workspace/team resource", roles: "manager, admin", mutationControl: "read-only", denial: "FORBIDDEN/NOT_FOUND" },
  create_issue_draft: { authentication: "Bearer + work:read", scope: "workspace proposal", roles: "member, manager, admin", mutationControl: "proposal only; confirmation required later", denial: "FORBIDDEN" },
  apply_issue_change: { authentication: "Bearer + work:write", scope: "workspace/team issue", roles: "member, manager, admin; override manager/admin", mutationControl: "confirmed=true + canonical action", denial: "FORBIDDEN/NOT_FOUND" },
  add_comment: { authentication: "Bearer + work:write", scope: "workspace/team issue", roles: "member, manager, admin", mutationControl: "confirmed=true + canonical action", denial: "FORBIDDEN/NOT_FOUND" },
};

function files(directory: string): string[] {
  return readdirSync(directory).flatMap((name) => {
    const path = join(directory, name);
    return statSync(path).isDirectory() ? files(path) : path.endsWith("route.ts") ? [path] : [];
  });
}

function routePath(file: string) {
  return `/${relative("src/app", file).replace(/\/route\.ts$/, "")}`;
}

function routeRows(file: string): MatrixRow[] {
  const source = readFileSync(file, "utf8");
  const methods = [...source.matchAll(/export (?:async function|const) (GET|POST|PATCH|PUT|DELETE)\b/g)].map((match) => match[1]);
  const path = routePath(file);
  return [...new Set(methods)].sort().map((method) => {
    const operation = `${method} ${path}`;
    if (path.startsWith("/api/v1/")) {
      if (!source.includes("resolveActor(")) throw new Error(`${operation} bypasses resolveActor().`);
      if ((source.match(/resolveActor\(/g)?.length ?? 0) < new Set(methods).size) {
        throw new Error(`${path} has fewer actor resolutions than exported operations.`);
      }
      const mutation = method !== "GET";
      return {
        operation,
        authentication: "Supabase session + active membership",
        scope: path.includes("[teamId]") ? "actor workspace + team" : path.includes("[") ? "actor workspace + resource" : "actor workspace",
        roles: mutation ? "member, manager, admin; application service narrows command role" : "member, manager, admin; team visibility enforced",
        mutationControl: mutation ? (source.includes("idempotencyKey(") ? "scoped Idempotency-Key + service policy" : "service policy") : "read-only",
        denial: "UNAUTHENTICATED/FORBIDDEN/NOT_FOUND",
      };
    }
    if (path === "/api/mcp") return { operation, authentication: "Bearer token + active membership", scope: "actor workspace + declared MCP scopes", roles: "member, manager, admin", mutationControl: "tool policy", denial: "401/FORBIDDEN" };
    if (path.startsWith("/api/webhooks/")) {
      const verifier = path.includes("gitlab") ? "verifyGitLabToken" : "verifySlackSignature";
      if (!source.includes(verifier)) throw new Error(`${operation} lacks ${verifier}.`);
      return { operation, authentication: "Provider signature/token", scope: "configured webhook workspace", roles: "provider only", mutationControl: "bounded body + persisted replay identity", denial: "FORBIDDEN" };
    }
    if (path.startsWith("/api/health")) return { operation, authentication: "Public infrastructure probe", scope: "no product data", roles: "anonymous", mutationControl: "read-only", denial: "503 when dependency unavailable" };
    if (path === "/api/openapi") return { operation, authentication: "Public contract", scope: "no product data", roles: "anonymous", mutationControl: "read-only", denial: "none" };
    if (path.startsWith("/auth/")) return { operation, authentication: "Supabase authentication flow", scope: "validated redirect/session", roles: "anonymous/authenticated", mutationControl: "auth provider contract", denial: "redirect/error" };
    throw new Error(`Unclassified operation: ${operation}`);
  });
}

function markdown(rows: MatrixRow[]) {
  const header = [
    "# Curve authorization matrix",
    "",
    "Generated by `npm run auth:matrix:write`; verified in CI by `npm run auth:matrix:verify`. Application-service checks remain authoritative after adapter authentication.",
    "",
    "| Operation | Authentication | Scope | Allowed roles | Mutation control | Stable denial |",
    "| --- | --- | --- | --- | --- | --- |",
  ];
  return `${[...header, ...rows.map((row) => `| \`${row.operation}\` | ${row.authentication} | ${row.scope} | ${row.roles} | ${row.mutationControl} | ${row.denial} |`)].join("\n")}\n`;
}

const routeOperations = ROOTS.flatMap((root) => files(root)).flatMap(routeRows);
const mcpSource = readFileSync("src/modules/agent/mcp-server.ts", "utf8");
const registeredTools = [...mcpSource.matchAll(/registerTool\("([^"]+)"/g)].map((match) => match[1]).sort();
const declaredTools = Object.keys(MCP_POLICIES).sort();
if (JSON.stringify(registeredTools) !== JSON.stringify(declaredTools)) {
  throw new Error("MCP tool registrations and authorization matrix entries differ.");
}
const mcpRows = declaredTools.map((name): MatrixRow => ({ operation: `MCP ${name}`, ...MCP_POLICIES[name] }));
const output = markdown([...routeOperations, ...mcpRows].sort((left, right) => left.operation.localeCompare(right.operation)));
const outputPath = resolve("docs/AUTHORIZATION-MATRIX.md");
if (process.argv.includes("--write")) {
  writeFileSync(outputPath, output);
  console.log(`Wrote ${routeOperations.length + mcpRows.length} authorization operations.`);
} else if (readFileSync(outputPath, "utf8") !== output) {
  throw new Error("Authorization matrix is stale. Run npm run auth:matrix:write and review the policy changes.");
} else {
  console.log(`Authorization matrix verified: ${routeOperations.length + mcpRows.length} operations.`);
}
