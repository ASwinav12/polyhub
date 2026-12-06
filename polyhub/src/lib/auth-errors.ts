export type AuthFlowContext = "login" | "recovery" | "signup" | "resend" | "email_change" | "password_update";

export type AuthErrorKind =
  | "unconfirmed"
  | "invalid_credentials"
  | "rate_limited"
  | "email_delivery"
  | "weak_password"
  | "already_registered"
  | "session_expired"
  | "network"
  | "invalid_username"
  | "unknown";

export type DescribedAuthError = {
  kind: AuthErrorKind;
  message: string;
};

export const EMAIL_DELIVERY_MESSAGE =
  "Email delivery failed on the server. The site's SMTP sender configuration needs attention (for Resend, the sender must be on a verified domain, or onboarding@resend.dev for testing to the account owner). Please contact the administrator.";

export const RATE_LIMIT_MESSAGE = "Too many attempts or emails in a short period. Please wait 15–60 minutes and try again.";

const NETWORK_MESSAGE =
  "Could not reach the authentication server. Check your internet connection (or allow requests to Supabase if a browser blocker is active) and try again.";

const EMAIL_SENDING_CONTEXTS: ReadonlySet<AuthFlowContext> = new Set(["recovery", "signup", "resend", "email_change"]);

/**
 * Maps Supabase GoTrue errors to accurate, non-sensitive user messages.
 *
 * Previously every login error (including 429 rate limits, 500s and blocked
 * network requests) was shown as "Incorrect email or password", and mailer
 * rejections (such as Resend refusing an unverified @gmail.com sender, where
 * GoTrue returns 500 `unexpected_failure` / "Error sending recovery email")
 * were shown as a generic "try again later".
 */
export function describeAuthError(
  error: { code?: string; message?: string; status?: number } | null | undefined,
  context: AuthFlowContext,
): DescribedAuthError {
  const code = (error?.code ?? "").toLowerCase();
  const raw = error?.message ?? "";
  const message = raw.toLowerCase();
  const status = error?.status ?? 0;

  if (code === "email_not_confirmed" || message.includes("email not confirmed")) {
    return {
      kind: "unconfirmed",
      message:
        "Your email address has not been confirmed yet. Open the confirmation link we sent you, or send a new one below.",
    };
  }

  if (
    status === 429 ||
    code.includes("rate_limit") ||
    code === "over_email_send_rate_limit" ||
    message.includes("rate limit") ||
    message.includes("too many requests") ||
    /security purposes|after \d+ seconds/.test(message)
  ) {
    return { kind: "rate_limited", message: RATE_LIMIT_MESSAGE };
  }

  if (
    raw === "Failed to fetch" ||
    code === "fetch_failed" ||
    message.includes("failed to fetch") ||
    message.includes("networkerror") ||
    message.includes("load failed")
  ) {
    return { kind: "network", message: NETWORK_MESSAGE };
  }

  if (
    message.includes("username_taken") ||
    message.includes("invalid_username") ||
    code === "validation_failed" && context === "signup" && message.includes("username")
  ) {
    return {
      kind: "invalid_username",
      message: message.includes("username_taken")
        ? "That username is already taken."
        : "Choose a username with 3-24 lowercase letters, numbers or underscores.",
    };
  }

  if (
    EMAIL_SENDING_CONTEXTS.has(context) &&
    (code === "unexpected_failure" ||
      code === "email_provider_disabled" ||
      code.startsWith("error_sending_") ||
      message.includes("error sending") ||
      message.includes("smtp") ||
      status === 500 ||
      status === 502 ||
      status === 504)
  ) {
    return { kind: "email_delivery", message: EMAIL_DELIVERY_MESSAGE };
  }

  if (code === "weak_password" || (message.includes("password") && !message.includes("invalid login"))) {
    if (code === "weak_password" || message.includes("at least") || message.includes("stronger") || message.includes("leaked")) {
      return {
        kind: "weak_password",
        message: "Choose a stronger password of at least 8 characters that has not appeared in a data breach.",
      };
    }
  }

  if (
    context === "signup" &&
    (code === "user_already_exists" || message.includes("already registered") || message.includes("already exists"))
  ) {
    return { kind: "already_registered", message: "An account with this email already exists. Try signing in." };
  }

  if (
    code === "session_not_found" ||
    code === "refresh_token_not_found" ||
    code === "reauthentication_needed" ||
    message.includes("auth session missing") ||
    message.includes("session has expired") ||
    (context === "password_update" && status === 401)
  ) {
    return {
      kind: "session_expired",
      message: "Your session has expired. Request a new reset link (or sign in again) and retry.",
    };
  }

  if (
    context === "login" &&
    (code === "invalid_credentials" || code === "invalid_grant" || status === 400 || message.includes("invalid login"))
  ) {
    return {
      kind: "invalid_credentials",
      message: "Incorrect email or password. Check the exact email address (including any extra digits) or use Forgot your password.",
    };
  }

  if (context === "email_change") {
    return {
      kind: "unknown",
      message: "Could not start the email change. Check the address and try again; if it is already in use, choose another one.",
    };
  }

  if (context === "password_update") {
    return {
      kind: "unknown",
      message: "Could not update the password. Open a fresh reset link and retry.",
    };
  }

  return {
    kind: "unknown",
    message:
      context === "login"
        ? "Sign-in could not be completed right now. Please try again shortly."
        : "The request could not be completed right now. Please try again shortly.",
  };
}
