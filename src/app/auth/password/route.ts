import { createServerClient } from "@supabase/ssr";
import { NextRequest, NextResponse } from "next/server";

export async function POST(request: NextRequest) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !publishableKey) return NextResponse.json({ error: "Authentication is not configured." }, { status: 503 });

  const form = await request.formData().catch(() => null);
  const email = typeof form?.get("email") === "string" ? String(form.get("email")).trim() : "";
  const password = typeof form?.get("password") === "string" ? String(form.get("password")) : "";
  if (!email || !password) return NextResponse.redirect(new URL("/login?error=missing_credentials", request.url), 303);

  const response = NextResponse.redirect(new URL("/w/curve/my-work", request.url), 303);
  const supabase = createServerClient(url, publishableKey, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (values) => values.forEach(({ name, value, options }) => response.cookies.set(name, value, options)),
    },
  });
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) return NextResponse.redirect(new URL("/login?error=invalid_credentials", request.url), 303);
  return response;
}
