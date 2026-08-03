import { NextRequest, NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/auth/server";
import { apiError, requestId } from "@/lib/api";
import { getWebRuntimeEnvironment, RuntimeConfigurationError } from "@/lib/env";

export async function GET(request: NextRequest) {
  const id = requestId(request.headers);
  let environment;
  try {
    environment = getWebRuntimeEnvironment();
  } catch (error) {
    if (error instanceof RuntimeConfigurationError) return apiError("CONFIGURATION_INVALID", error.message, 503, id);
    throw error;
  }
  if (environment.CURVE_DEMO_MODE) return apiError("CONFIGURATION_INVALID", "Google authentication is unavailable in demo mode.", 503, id);
  const supabase = await createSupabaseServerClient();
  const origin = environment.NEXT_PUBLIC_APP_URL!;
  const { data, error } = await supabase.auth.signInWithOAuth({ provider: "google", options: { redirectTo: `${origin}/auth/callback`, scopes: "openid email profile" } });
  if (error || !data.url) return NextResponse.redirect(new URL("/login?error=oauth_start_failed", request.url));
  return NextResponse.redirect(data.url);
}
