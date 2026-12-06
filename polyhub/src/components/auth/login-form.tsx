"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ExternalLink, LogIn, Mail } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Alert, Spinner } from "@/components/ui/feedback";
import { Field, Input } from "@/components/ui/form";
import { describeAuthError } from "@/lib/auth-errors";
import { canPersistSessionCookies, createClient } from "@/lib/supabase/client";
import { createEmailFlowClient } from "@/lib/supabase/email-flow";
import { loginSchema } from "@/lib/validations";

export function LoginForm({ next, message }: { next: string; message?: string }) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [unconfirmed, setUnconfirmed] = useState<string | null>(null);
  const [resent, setResent] = useState(false);
  const [cookiesBlocked, setCookiesBlocked] = useState(false);
  const [currentUrl, setCurrentUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  function checkCookieSupport() {
    if (!cookiesBlocked && !canPersistSessionCookies()) {
      setCurrentUrl(window.location.href);
      setCookiesBlocked(true);
    }
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setUnconfirmed(null);
    setResent(false);
    if (!canPersistSessionCookies()) {
      checkCookieSupport();
      return;
    }
    const parsed = loginSchema.safeParse({ email, password });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? "Check your details.");
      return;
    }
    setBusy(true);
    const supabase = createClient();
    const { error: signInError } = await supabase.auth.signInWithPassword({
      email: parsed.data.email,
      password: parsed.data.password,
    });
    setBusy(false);
    if (signInError) {
      const described = describeAuthError(signInError, "login");
      if (described.kind === "unconfirmed") setUnconfirmed(parsed.data.email);
      setError(described.message);
      return;
    }
    // Navigate to the destination first, then refresh so the destination's RSC
    // payload and navbar pick up the new session cookie instead of serving a
    // cached signed-out tree. (Never call refresh() while still on /login.)
    router.replace(next);
    router.refresh();
  }

  async function resendConfirmation() {
    if (!unconfirmed) return;
    setBusy(true);
    setError(null);
    const auth = createEmailFlowClient();
    const { error: resendError } = await auth.auth.resend({
      type: "signup",
      email: unconfirmed,
      options: { emailRedirectTo: `${window.location.origin}/auth/confirm?next=${encodeURIComponent(next)}` },
    });
    setBusy(false);
    if (resendError) {
      setError(describeAuthError(resendError, "resend").message);
      return;
    }
    setResent(true);
  }

  return (
    <form onSubmit={(event) => void submit(event)} className="space-y-4" noValidate>
      {cookiesBlocked && (
        <Alert variant="warning" title="Open in a new tab to sign in">
          <p>
            This embedded preview blocks session cookies, so signing in here would immediately return you to this page.
          </p>
          {currentUrl && (
            <a
              href={currentUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-2 inline-flex items-center gap-1.5 font-medium text-brand hover:underline"
            >
              <ExternalLink className="h-3.5 w-3.5" /> Open PolyHub in a new browser tab
            </a>
          )}
        </Alert>
      )}
      {message && <Alert variant="success">{message}</Alert>}
      {error && <Alert variant="error">{error}</Alert>}
      {resent && <Alert variant="success">If an unconfirmed account exists for that address, a new confirmation link is on its way.</Alert>}

      <Field label="Email" htmlFor="login-email" required>
        <Input
          id="login-email"
          type="email"
          autoComplete="email"
          value={email}
          onFocus={checkCookieSupport}
          onChange={(event) => setEmail(event.target.value)}
          placeholder="you@example.com"
        />
      </Field>

      <Field
        label="Password"
        htmlFor="login-password"
        required
        hint={
          <Link href="/forgot-password" className="text-brand hover:underline">
            Forgot your password?
          </Link>
        }
      >
        <Input
          id="login-password"
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
        />
      </Field>

      {unconfirmed && !resent && (
        <Button type="button" variant="secondary" className="w-full" onClick={() => void resendConfirmation()} disabled={busy}>
          {busy ? <Spinner /> : <Mail className="h-4 w-4" />}
          Resend confirmation email
        </Button>
      )}

      <Button type="submit" size="lg" className="w-full" disabled={busy || cookiesBlocked}>
        {busy ? <Spinner /> : <LogIn className="h-4 w-4" />}
        Sign in
      </Button>
    </form>
  );
}
