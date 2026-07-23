import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { apiError, isCrossOriginMutation, requestId } from "@/lib/api";
import { getWebRuntimeEnvironment, RuntimeConfigurationError } from "@/lib/env";
import { FixedWindowRateLimiter } from "@/lib/rate-limit";
import { applySecurityHeaders } from "@/lib/security-headers";

const apiRateLimiter = new FixedWindowRateLimiter(240, 60_000);
const mcpRateLimiter = new FixedWindowRateLimiter(120, 60_000);
const maxApiBodyBytes = 1_048_576;

function clientKey(request: NextRequest) {
  return request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || request.headers.get("x-real-ip") || "unknown";
}

function tooLarge(request: NextRequest) {
  const length = Number(request.headers.get("content-length") ?? "0");
  return Number.isFinite(length) && length > maxApiBodyBytes;
}

function limitedResponse(request: NextRequest, id: string) {
  const isMcp = request.nextUrl.pathname.startsWith("/api/mcp");
  const decision = (isMcp ? mcpRateLimiter : apiRateLimiter).consume(`${isMcp ? "mcp" : "api"}:${clientKey(request)}`);
  if (decision.allowed) return null;
  const response = apiError("RATE_LIMITED", "Request rate limit exceeded.", 429, id, { retryAfterSeconds: decision.retryAfterSeconds });
  response.headers.set("retry-after", String(decision.retryAfterSeconds));
  response.headers.set("x-rate-limit-remaining", "0");
  return response;
}

export async function proxy(request: NextRequest) {
  const id = requestId(request.headers);
  const nonce = crypto.randomUUID().replaceAll("-", "");
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("x-request-id", id);
  const nextResponse = () => NextResponse.next({ request: { headers: requestHeaders } });
  const secureResponse = (response: NextResponse) => applySecurityHeaders(response, nonce, request.nextUrl.protocol === "https:") as NextResponse;
  let environment;
  try {
    environment = getWebRuntimeEnvironment();
  } catch (error) {
    if (error instanceof RuntimeConfigurationError) return secureResponse(apiError("CONFIGURATION_INVALID", error.message, 503, id));
    throw error;
  }
  const isApiRequest = request.nextUrl.pathname.startsWith("/api/v1/") || request.nextUrl.pathname.startsWith("/api/mcp");
  if (isApiRequest) {
    if (isCrossOriginMutation(request, environment.NEXT_PUBLIC_APP_URL)) return secureResponse(apiError("FORBIDDEN", "Cross-origin mutations are not allowed.", 403, id));
    if (tooLarge(request)) return secureResponse(apiError("PAYLOAD_TOO_LARGE", "Request body exceeds the 1 MiB limit.", 413, id));
    const limited = limitedResponse(request, id);
    if (limited) return secureResponse(limited);
    // API handlers perform their own cookie/bearer authentication and return typed errors.
    return secureResponse(nextResponse());
  }
  if (environment.CURVE_DEMO_MODE) return secureResponse(nextResponse());
  const url = environment.NEXT_PUBLIC_SUPABASE_URL!;
  const key = environment.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!;
  let response = nextResponse();
  const supabase = createServerClient(url, key, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (values) => {
        values.forEach(({ name, value }) => request.cookies.set(name, value));
        response = nextResponse();
        values.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
      },
    },
  });
  const { data } = await supabase.auth.getClaims();
  if (!data?.claims) {
    const login = request.nextUrl.clone(); login.pathname = "/login"; login.searchParams.set("next", request.nextUrl.pathname);
    return secureResponse(NextResponse.redirect(login));
  }
  const domain = environment.ALLOWED_GOOGLE_DOMAIN;
  const email = typeof data.claims.email === "string" ? data.claims.email : "";
  if (domain && !email.toLowerCase().endsWith(`@${domain.toLowerCase()}`)) return secureResponse(new NextResponse("Workspace access is restricted.", { status: 403 }));
  return secureResponse(response);
}

export const config = { matcher: ["/w/:path*", "/api/v1/:path*", "/api/mcp"] };
