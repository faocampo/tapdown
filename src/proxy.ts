import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { getRuntimeEnvironment, RuntimeConfigurationError } from "@/lib/env";

export async function proxy(request: NextRequest) {
  let environment;
  try {
    environment = getRuntimeEnvironment();
  } catch (error) {
    if (error instanceof RuntimeConfigurationError) return new NextResponse("Authentication is not configured.", { status: 503 });
    throw error;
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

export const config = { matcher: ["/w/:path*"] };
