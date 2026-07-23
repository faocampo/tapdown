import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { createCurveMcpServer, MCP_SCOPES } from "@/modules/agent/mcp-server";
import { createClient } from "@supabase/supabase-js";
import { resolveActorFromAuthenticatedUser } from "@/lib/auth/actor";
import type { TransitionActor } from "@/modules/kanban/domain/types";
import { getRuntimeEnvironment, RuntimeConfigurationError } from "@/lib/env";

export const dynamic = "force-dynamic";

async function handle(request: Request) {
  let environment;
  try {
    environment = getRuntimeEnvironment();
  } catch (error) {
    if (error instanceof RuntimeConfigurationError) return Response.json({ error: "service_unavailable", error_description: "Authentication is not configured." }, { status: 503 });
    throw error;
  }
  const authorization = request.headers.get("authorization");
  if (!authorization?.startsWith("Bearer ")) {
    return Response.json({ error: "unauthorized", error_description: "A workspace-scoped bearer token is required." }, { status: 401, headers: { "www-authenticate": "Bearer" } });
  }
  const token = authorization.slice(7);
  if (environment.CURVE_DEMO_MODE) return Response.json({ error: "service_unavailable", error_description: "MCP is unavailable in demo mode." }, { status: 503 });
  const supabase = createClient(environment.NEXT_PUBLIC_SUPABASE_URL!, environment.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
  const { data, error } = await supabase.auth.getUser(token);
  if (error || !data.user) return Response.json({ error: "unauthorized", error_description: "The bearer token is invalid or expired." }, { status: 401, headers: { "www-authenticate": "Bearer" } });
  const actor: TransitionActor = await resolveActorFromAuthenticatedUser(data.user);
  const declaredScopes = data.user.app_metadata && Array.isArray(data.user.app_metadata.curve_mcp_scopes)
    ? data.user.app_metadata.curve_mcp_scopes.filter((scope): scope is (typeof MCP_SCOPES)[number] => typeof scope === "string" && MCP_SCOPES.includes(scope as (typeof MCP_SCOPES)[number]))
    : [];
  const scopes = [...new Set(["work:read", ...declaredScopes])];
  const server = createCurveMcpServer(actor, scopes);
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await server.connect(transport);
  return transport.handleRequest(request, { authInfo: { token, clientId: "curve-mcp-client", scopes } });
}

export const GET = handle;
export const POST = handle;
export const DELETE = handle;
