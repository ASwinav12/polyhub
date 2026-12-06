import { NextResponse, type NextRequest } from "next/server";
import type { EmailOtpType } from "@supabase/supabase-js";
import { createServerSupabase } from "@/lib/supabase/server";
import { safeNextPath } from "@/components/auth/auth-shell";

/** One-time-password types Supabase sends by e-mail. */
const OTP_TYPES: EmailOtpType[] = ["signup", "invite", "magiclink", "recovery", "email_change", "email"];

/** Where a link lands when the e-mail template does not carry a `next` parameter. */
const DEFAULT_NEXT: Partial<Record<EmailOtpType, string>> = {
  recovery: "/reset-password",
  invite: "/set-password",
  email_change: "/dashboard?tab=settings",
};

// Supabase sends the SHA-224 hash of the one-time code (56 hex characters).
// The pattern is a little wider so a future token format is not rejected,
// while malformed input never reaches the auth server.
const TOKEN_HASH = /^[A-Za-z0-9_-]{32,256}$/;
const AUTH_CODE = /^[A-Za-z0-9._~+/-]{8,1024}$/;

const INVALID_LINK = "That link is invalid or has expired. Please sign in, or request a new link.";
const INVALID_CODE =
  "That link is invalid, has expired, or was opened in a different browser. Please sign in, or request a new link.";

/**
 * Redirects with a relative Location. `request.url` can carry the internal
 * host behind a proxy (the workspace preview, a load balancer), which the
 * visitor's browser could not reach. `next` has already been checked by
 * safeNextPath, so it is always a same-origin path.
 */
function redirect(path: string, query?: Record<string, string>) {
  const target = new URL(path, "http://localhost");
  for (const [key, value] of Object.entries(query ?? {})) target.searchParams.set(key, value);
  return new NextResponse(null, {
    status: 303,
    headers: { location: `${target.pathname}${target.search}` },
  });
}

/**
 * Completes e-mail confirmation, password-recovery and e-mail-change links.
 *
 * Two link shapes reach this route:
 *  - `?code=…`      PKCE authorization code; it can only be exchanged in
 *                    the browser that started the flow. PolyHub's email
 *                    flows use the token-hash templates instead.
 *  - `?token_hash=…&type=…`  Works in any browser. The templates in
 *                    docs/EMAIL_TEMPLATES.md use this shape.
 */
export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl;
  const code = searchParams.get("code");
  const tokenHash = searchParams.get("token_hash");
  const type = searchParams.get("type");
  const otpType = type && OTP_TYPES.includes(type as EmailOtpType) ? (type as EmailOtpType) : null;

  // A recovery link always ends on the password form. Every other kind of
  // link continues to `next`, which safeNextPath limits to this site.
  const next =
    otpType === "recovery"
      ? "/reset-password"
      : otpType === "invite"
        ? safeNextPath(searchParams.get("next"), "/set-password")
        : safeNextPath(searchParams.get("next"), (otpType && DEFAULT_NEXT[otpType]) || "/dashboard");

  if (code) {
    if (!AUTH_CODE.test(code)) return redirect("/login", { message: INVALID_CODE });
  } else if (tokenHash && otpType) {
    if (!TOKEN_HASH.test(tokenHash)) return redirect("/login", { message: INVALID_LINK });
  } else {
    return redirect("/login", { message: INVALID_LINK });
  }

  const supabase = await createServerSupabase();
  const { data, error } = code
    ? await supabase.auth.exchangeCodeForSession(code)
    : await supabase.auth.verifyOtp({ type: otpType!, token_hash: tokenHash! });

  if (error) return redirect("/login", { message: code ? INVALID_CODE : INVALID_LINK });

  // With secure email change the first of the two confirmation links only
  // records its half. Supabase issues no session until the second link is
  // opened, so the settings page explains what is still missing.
  if (!code && !data.session && otpType === "email_change") {
    return redirect(next, { notice: "email_change_pending" });
  }
  return redirect(next);
}
