import { createBrowserClient } from "@supabase/ssr";
import type { Database } from "@/lib/database.types";

let browserClient: ReturnType<typeof createBrowserClient<Database>> | null = null;

/**
 * True only when a same-origin session cookie can actually be written and read
 * back. Checking `typeof document.cookie === "string"` is not enough: inside a
 * sandboxed preview iframe (no `allow-same-origin`) or when third-party storage
 * is blocked, reading `document.cookie` returns "" instead of throwing and
 * writes are silently dropped. Supabase then signs in in memory, but the next
 * request reaches `proxy.ts` without a session cookie and bounces to /login.
 */
export function canPersistSessionCookies(): boolean {
  if (typeof document === "undefined") return true;
  const key = "__ph_cookie_probe";
  const secure = typeof window !== "undefined" && window.location.protocol === "https:" ? "; Secure" : "";
  try {
    document.cookie = `${key}=1; path=/; SameSite=Lax${secure}`;
    const readable = document.cookie.split("; ").some((entry) => entry === `${key}=1`);
    document.cookie = `${key}=; path=/; Max-Age=0; SameSite=Lax${secure}`;
    return readable;
  } catch {
    return false;
  }
}

/** True when rendered inside an iframe (e.g. the workspace live preview). */
export function isEmbeddedFrame(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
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
        auth: canPersistSessionCookies()
          ? undefined
          : { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      },
    );
  }
  return browserClient;
}
