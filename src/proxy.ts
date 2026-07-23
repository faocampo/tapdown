import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { isCrossOriginMutation } from "@/lib/api";
import { getRuntimeEnvironment, RuntimeConfigurationError } from "@/lib/env";
import { FixedWindowRateLimiter } from "@/lib/rate-limit";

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

function limitedResponse(request: NextRequest) {
  const isMcp = request.nextUrl.pathname.startsWith("/api/mcp");
  const decision = (isMcp ? mcpRateLimiter : apiRateLimiter).consume(`${isMcp ? "mcp" : "api"}:${clientKey(request)}`);
  if (decision.allowed) return null;
  return NextResponse.json({ error: { code: "RATE_LIMITED", message: "Request rate limit exceeded.", retryAfterSeconds: decision.retryAfterSeconds } }, { status: 429, headers: { "retry-after": String(decision.retryAfterSeconds), "x-rate-limit-remaining": "0" } });
}

export async function proxy(request: NextRequest) {
  let environment;
  try {
    environment = getRuntimeEnvironment();
  } catch (error) {
    if (error instanceof RuntimeConfigurationError) return new NextResponse("Authentication is not configured.", { status: 503 });
    throw error;
  }
  const isApiRequest = request.nextUrl.pathname.startsWith("/api/v1/") || request.nextUrl.pathname.startsWith("/api/mcp");
  if (isApiRequest) {
    if (isCrossOriginMutation(request, environment.NEXT_PUBLIC_APP_URL)) return NextResponse.json({ error: { code: "FORBIDDEN", message: "Cross-origin mutations are not allowed." } }, { status: 403 });
    if (tooLarge(request)) return NextResponse.json({ error: { code: "PAYLOAD_TOO_LARGE", message: "Request body exceeds the 1 MiB limit." } }, { status: 413 });
    const limited = limitedResponse(request);
    if (limited) return limited;
    // API handlers perform their own cookie/bearer authentication and return typed errors.
    return NextResponse.next({ request });
  }
  if (environment.CURVE_DEMO_MODE) return NextResponse.next();
  const url = environment.NEXT_PUBLIC_SUPABASE_URL;
  const key = environment.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) return new NextResponse("Authentication is not configured.", { status: 503 });
  let response = NextResponse.next({ request });
  const supabase = createServerClient(url, key, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (values) => {
        values.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request });
        values.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
      },
    },
  });
  const { data } = await supabase.auth.getClaims();
  if (!data?.claims) {
    const login = request.nextUrl.clone(); login.pathname = "/login"; login.searchParams.set("next", request.nextUrl.pathname);
    return NextResponse.redirect(login);
  }
  const domain = process.env.ALLOWED_GOOGLE_DOMAIN;
  const email = typeof data.claims.email === "string" ? data.claims.email : "";
  if (domain && !email.toLowerCase().endsWith(`@${domain.toLowerCase()}`)) return new NextResponse("Workspace access is restricted.", { status: 403 });
  return response;
}

export const config = { matcher: ["/w/:path*", "/api/v1/:path*", "/api/mcp"] };
