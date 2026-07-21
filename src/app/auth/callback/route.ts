import { NextRequest, NextResponse } from "next/server";
import { createSupabaseServerClient, hasSupabaseConfiguration } from "@/lib/auth/server";

export async function GET(request: NextRequest) {
  const code = request.nextUrl.searchParams.get("code");
  if (!code || !hasSupabaseConfiguration()) return NextResponse.redirect(new URL("/login?error=invalid_callback", request.url));
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.auth.exchangeCodeForSession(code);
  if (error) return NextResponse.redirect(new URL("/login?error=session_exchange_failed", request.url));
  return NextResponse.redirect(new URL("/w/curve/my-work", request.url));
}
