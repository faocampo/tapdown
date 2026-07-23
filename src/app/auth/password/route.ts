import { createServerClient } from "@supabase/ssr";
import { NextRequest, NextResponse } from "next/server";
import { apiError, requestId } from "@/lib/api";
import { getWebRuntimeEnvironment, RuntimeConfigurationError } from "@/lib/env";

export async function POST(request: NextRequest) {
  const id = requestId(request.headers);
  let environment;
  try {
    environment = getWebRuntimeEnvironment();
  } catch (error) {
    if (error instanceof RuntimeConfigurationError) return apiError("CONFIGURATION_INVALID", error.message, 503, id);
    throw error;
  }
  if (environment.CURVE_DEMO_MODE) return apiError("CONFIGURATION_INVALID", "Password authentication is unavailable in demo mode.", 503, id);

  const form = await request.formData().catch(() => null);
  const email = typeof form?.get("email") === "string" ? String(form.get("email")).trim() : "";
  const password = typeof form?.get("password") === "string" ? String(form.get("password")) : "";
  if (!email || !password) return NextResponse.redirect(new URL("/login?error=missing_credentials", request.url), 303);

  const response = NextResponse.redirect(new URL("/w/curve/my-work", request.url), 303);
  const supabase = createServerClient(environment.NEXT_PUBLIC_SUPABASE_URL!, environment.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (values) => values.forEach(({ name, value, options }) => response.cookies.set(name, value, options)),
    },
  });
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) return NextResponse.redirect(new URL("/login?error=invalid_credentials", request.url), 303);
  return response;
}
