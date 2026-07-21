import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { createCurveMcpServer } from "@/modules/agent/mcp-server";

export const dynamic = "force-dynamic";

async function handle(request: Request) {
  const authorization = request.headers.get("authorization");
  if (!authorization?.startsWith("Bearer ")) {
    return Response.json({ error: "unauthorized", error_description: "A workspace-scoped bearer token is required." }, { status: 401, headers: { "www-authenticate": "Bearer" } });
  }
  // Production validates this bearer token with Supabase and resolves the caller's workspace membership here.
  const token = authorization.slice(7);
  const server = createCurveMcpServer();
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await server.connect(transport);
  return transport.handleRequest(request, { authInfo: { token, clientId: "curve-mcp-client", scopes: ["work:read", "work:write"] } });
}

export const GET = handle;
export const POST = handle;
export const DELETE = handle;
