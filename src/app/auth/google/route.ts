import { NextRequest, NextResponse } from "next/server";
import { createSupabaseServerClient, hasSupabaseConfiguration } from "@/lib/auth/server";

export async function GET(request: NextRequest) {
  if (!hasSupabaseConfiguration()) return NextResponse.json({ error: "AUTH_NOT_CONFIGURED" }, { status: 503 });
  const supabase = await createSupabaseServerClient();
  const origin = process.env.NEXT_PUBLIC_APP_URL ?? request.nextUrl.origin;
  const { data, error } = await supabase.auth.signInWithOAuth({ provider: "google", options: { redirectTo: `${origin}/auth/callback`, scopes: "openid email profile" } });
  if (error || !data.url) return NextResponse.redirect(new URL("/login?error=oauth_start_failed", request.url));
  return NextResponse.redirect(data.url);
}
