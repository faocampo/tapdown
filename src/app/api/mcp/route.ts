import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { createCurveMcpServer, MCP_SCOPES } from "@/modules/agent/mcp-server";
import { createClient } from "@supabase/supabase-js";
import { resolveActorFromAuthenticatedUser } from "@/lib/auth/actor";
import type { TransitionActor } from "@/modules/kanban/domain/types";
import { getWebRuntimeEnvironment, RuntimeConfigurationError } from "@/lib/env";
import { apiError, requestId } from "@/lib/api";

export const dynamic = "force-dynamic";

export async function handleMcpRequest(request: Request) {
  const id = requestId(request.headers);
  let environment;
  try {
    environment = getWebRuntimeEnvironment();
  } catch (error) {
    if (error instanceof RuntimeConfigurationError) return apiError("CONFIGURATION_INVALID", error.message, 503, id);
    throw error;
  }
  const authorization = request.headers.get("authorization");
  if (!authorization?.startsWith("Bearer ")) {
    const response = apiError("UNAUTHENTICATED", "A workspace-scoped bearer token is required.", 401, id);
    response.headers.set("www-authenticate", "Bearer");
    return response;
  }
  const token = authorization.slice(7);
  if (environment.CURVE_DEMO_MODE) return apiError("CONFIGURATION_INVALID", "MCP is unavailable in demo mode.", 503, id);
  const supabase = createClient(environment.NEXT_PUBLIC_SUPABASE_URL!, environment.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
  const { data, error } = await supabase.auth.getUser(token);
  if (error || !data.user) {
    const response = apiError("UNAUTHENTICATED", "The bearer token is invalid or expired.", 401, id);
    response.headers.set("www-authenticate", "Bearer");
    return response;
  }
  const actor: TransitionActor = await resolveActorFromAuthenticatedUser(data.user, environment);
  const declaredScopes = data.user.app_metadata && Array.isArray(data.user.app_metadata.curve_mcp_scopes)
    ? data.user.app_metadata.curve_mcp_scopes.filter((scope): scope is (typeof MCP_SCOPES)[number] => typeof scope === "string" && MCP_SCOPES.includes(scope as (typeof MCP_SCOPES)[number]))
    : [];
  const scopes = [...new Set(["work:read", ...declaredScopes])];
  const server = createCurveMcpServer(actor, scopes);
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await server.connect(transport);
  return transport.handleRequest(request, { authInfo: { token, clientId: "curve-mcp-client", scopes } });
}

export const GET = handleMcpRequest;
export const POST = handleMcpRequest;
export const DELETE = handleMcpRequest;
