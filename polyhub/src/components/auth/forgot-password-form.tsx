"use client";

import { useState } from "react";
import { Mail } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Alert, Spinner } from "@/components/ui/feedback";
import { Field, Input } from "@/components/ui/form";
import { describeAuthError } from "@/lib/auth-errors";
import { createEmailFlowClient } from "@/lib/supabase/email-flow";

export function ForgotPasswordForm() {
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setError("Enter a valid email address.");
      return;
    }
    setBusy(true);
    // Sent without a PKCE challenge so the link's token hash can be verified
    // by /auth/confirm in any browser (see lib/supabase/email-flow.ts).
    const auth = createEmailFlowClient();
    const { error: resetError } = await auth.auth.resetPasswordForEmail(email.trim(), {
      redirectTo: `${window.location.origin}/auth/confirm?next=${encodeURIComponent("/reset-password")}`,
    });
    setBusy(false);
    if (resetError) {
      setError(describeAuthError(resetError, "recovery").message);
      return;
    }
    setSent(true);
  }

  if (sent) {
    return (
      <Alert variant="success" title="Check your inbox">
        If an account exists for {email}, a password reset link is on its way. The link expires after a short time.
      </Alert>
    );
  }

  return (
    <form onSubmit={(event) => void submit(event)} className="space-y-4" noValidate>
      {error && <Alert variant="error">{error}</Alert>}
      <Field label="Email" htmlFor="forgot-email" required>
        <Input
          id="forgot-email"
          type="email"
          autoComplete="email"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          placeholder="you@example.com"
        />
      </Field>
      <Button type="submit" size="lg" className="w-full" disabled={busy}>
        {busy ? <Spinner /> : <Mail className="h-4 w-4" />}
        Send reset link
      </Button>
    </form>
  );
}
