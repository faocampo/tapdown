import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { createCurveMcpServer } from "@/modules/agent/mcp-server";
import { createClient } from "@supabase/supabase-js";
import { hasSupabaseConfiguration } from "@/lib/auth/server";
import { resolveActorFromAuthenticatedUser } from "@/lib/auth/actor";
import { teams } from "@/modules/work/infrastructure/seed";
import type { TransitionActor } from "@/modules/kanban/domain/types";

export const dynamic = "force-dynamic";

async function handle(request: Request) {
  const authorization = request.headers.get("authorization");
  if (!authorization?.startsWith("Bearer ")) {
    return Response.json({ error: "unauthorized", error_description: "A workspace-scoped bearer token is required." }, { status: 401, headers: { "www-authenticate": "Bearer" } });
  }
  const token = authorization.slice(7);
  let actor: TransitionActor = { userId: "u1", workspaceId: "workspace-curve", role: "admin", teamIds: teams.map((team) => team.id) };
  if (hasSupabaseConfiguration()) {
    const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
    const { data, error } = await supabase.auth.getUser(token);
    const metadata = data.user?.app_metadata as { workspace_id?: string; workspace_role?: TransitionActor["role"]; team_ids?: string[] } | undefined;
    if (error || !data.user || !metadata?.workspace_id || !metadata.workspace_role) return Response.json({ error: "unauthorized", error_description: "The bearer token has no active workspace membership." }, { status: 401, headers: { "www-authenticate": "Bearer" } });
    actor = await resolveActorFromAuthenticatedUser(data.user);
  }
  const server = createCurveMcpServer(actor);
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await server.connect(transport);
  return transport.handleRequest(request, { authInfo: { token, clientId: "curve-mcp-client", scopes: ["work:read", "work:write"] } });
}

export const GET = handle;
export const POST = handle;
export const DELETE = handle;
