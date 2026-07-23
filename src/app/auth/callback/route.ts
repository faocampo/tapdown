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
  const code = request.nextUrl.searchParams.get("code");
  if (!code || environment.CURVE_DEMO_MODE) return NextResponse.redirect(new URL(`/login?error=invalid_callback&requestId=${encodeURIComponent(id)}`, request.url));
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.auth.exchangeCodeForSession(code);
  if (error) return NextResponse.redirect(new URL("/login?error=session_exchange_failed", request.url));
  return NextResponse.redirect(new URL("/w/curve/my-work", request.url));
}
