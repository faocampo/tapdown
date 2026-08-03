import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { getWebRuntimeEnvironment, RuntimeConfigurationError } from "@/lib/env";

export function hasSupabaseConfiguration() {
  try {
    const environment = getWebRuntimeEnvironment();
    return Boolean(environment.NEXT_PUBLIC_SUPABASE_URL && environment.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY);
  } catch (error) {
    if (error instanceof RuntimeConfigurationError) return false;
    throw error;
  }
}

export async function createSupabaseServerClient() {
  const cookieStore = await cookies();
  const environment = getWebRuntimeEnvironment();
  return createServerClient(environment.NEXT_PUBLIC_SUPABASE_URL!, environment.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, {
    cookies: {
      getAll: () => cookieStore.getAll(),
      setAll: (values) => values.forEach(({ name, value, options }) => cookieStore.set(name, value, options)),
    },
  });
}
