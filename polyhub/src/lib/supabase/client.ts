import { createBrowserClient } from "@supabase/ssr";
import type { Database } from "@/lib/database.types";

let browserClient: ReturnType<typeof createBrowserClient<Database>> | null = null;

/** False only inside a sandboxed frame, where reading document.cookie throws. */
function cookiesAreAccessible() {
  if (typeof document === "undefined") return true;
  try {
    return typeof document.cookie === "string";
  } catch {
    return false;
  }
}

/** Supabase client for Client Components (uses the public key; RLS enforces access). */
export function createClient() {
  if (!browserClient) {
    browserClient = createBrowserClient<Database>(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
      {
        // A sandboxed preview frame cannot read or write cookies, so no session
        // can be kept there. Stay in memory instead of throwing on every
        // storage access; the page still works as a signed-out visitor.
        auth: cookiesAreAccessible()
          ? undefined
          : { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      },
    );
  }
  return browserClient;
}
