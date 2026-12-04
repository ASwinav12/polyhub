"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { LogIn, Mail } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Alert, Spinner } from "@/components/ui/feedback";
import { Field, Input } from "@/components/ui/form";
import { createClient } from "@/lib/supabase/client";
import { createEmailFlowClient } from "@/lib/supabase/email-flow";
import { loginSchema } from "@/lib/validations";

export function LoginForm({ next, message }: { next: string; message?: string }) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [unconfirmed, setUnconfirmed] = useState<string | null>(null);
  const [resent, setResent] = useState(false);
  const [busy, setBusy] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setUnconfirmed(null);
    setResent(false);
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
      const code = (signInError as { code?: string }).code ?? "";
      if (code === "email_not_confirmed" || /email not confirmed/i.test(signInError.message)) {
        setUnconfirmed(parsed.data.email);
        setError("Your email address has not been confirmed yet. Open the confirmation link we sent you, or send a new one below.");
        return;
      }
      setError("Incorrect email or password. Please try again.");
      return;
    }
    // The session cookie is set, so the destination is fetched with it. Do not
    // refresh here: the proxy redirects /login for a signed-in user, and the
    // Next.js client cannot decode a redirected RSC response — it logs an error
    // and falls back to a full page load.
    router.push(next);
  }

  async function resendConfirmation() {
    if (!unconfirmed) return;
    setBusy(true);
    const auth = createEmailFlowClient();
    const { error: resendError } = await auth.auth.resend({
      type: "signup",
      email: unconfirmed,
      options: { emailRedirectTo: `${window.location.origin}/auth/confirm?next=${encodeURIComponent(next)}` },
    });
    setBusy(false);
    if (resendError) {
      setError("Could not send the confirmation email right now. Please try again later.");
      return;
    }
    setResent(true);
  }

  return (
    <form onSubmit={(event) => void submit(event)} className="space-y-4" noValidate>
      {message && <Alert variant="success">{message}</Alert>}
      {error && <Alert variant="error">{error}</Alert>}
      {resent && <Alert variant="success">If an unconfirmed account exists for that address, a new confirmation link is on its way.</Alert>}

      <Field label="Email" htmlFor="login-email" required>
        <Input
          id="login-email"
          type="email"
          autoComplete="email"
          value={email}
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

      <Button type="submit" size="lg" className="w-full" disabled={busy}>
        {busy ? <Spinner /> : <LogIn className="h-4 w-4" />}
        Sign in
      </Button>
    </form>
  );
}
