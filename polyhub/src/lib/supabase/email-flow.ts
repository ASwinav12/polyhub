import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";

/**
 * Supabase client used only to send the transactional auth e-mails: sign-up
 * confirmation, password recovery and e-mail change.
 *
 * The app's own clients use the PKCE flow and attach a code challenge to
 * those three requests. Supabase then e-mails a `pkce_…` token that can only
 * be exchanged in the browser that started the request, so the TokenHash link
 * in the e-mail cannot be verified on the server when it is opened on another
 * device. This client omits the code challenge, so the e-mail carries a token
 * hash that /auth/confirm verifies server-side in any browser.
 *
 * It never persists a session: /auth/confirm creates the session, and the
 * e-mail change flow hands it the current session for the duration of one call.
 */
export function createEmailFlowClient() {
  return createClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      auth: {
        flowType: "implicit",
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
    },
  );
}
