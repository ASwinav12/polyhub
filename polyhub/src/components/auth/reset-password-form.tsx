"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { KeyRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Alert, Spinner } from "@/components/ui/feedback";
import { Field, Input } from "@/components/ui/form";
import { describeAuthError } from "@/lib/auth-errors";
import { createClient } from "@/lib/supabase/client";
import { resetPasswordSchema } from "@/lib/validations";

export function ResetPasswordForm({ mode = "reset" }: { mode?: "reset" | "set" }) {
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [expired, setExpired] = useState(false);
  const [busy, setBusy] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setExpired(false);
    const parsed = resetPasswordSchema.safeParse({ password, confirm });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? "Check the passwords.");
      return;
    }
    setBusy(true);
    const supabase = createClient();
    const { error: updateError } = await supabase.auth.updateUser({ password });
    setBusy(false);
    if (updateError) {
      const described = describeAuthError(updateError, "password_update");
      if (described.kind === "session_expired") setExpired(true);
      setError(described.message);
      return;
    }
    router.replace(mode === "set" ? "/dashboard" : "/dashboard?tab=settings");
    router.refresh();
  }

  return (
    <form onSubmit={(event) => void submit(event)} className="space-y-4" noValidate>
      {error && <Alert variant="error">{error}</Alert>}
      {expired && (
        <Alert variant="info">
          <Link href="/forgot-password" className="font-medium text-brand hover:underline">
            Request a new password reset link
          </Link>
        </Alert>
      )}
      <Field label="New password" htmlFor="new-password" required hint="At least 8 characters">
        <Input
          id="new-password"
          type="password"
          autoComplete="new-password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
        />
      </Field>
      <Field label="Confirm password" htmlFor="confirm-password" required>
        <Input
          id="confirm-password"
          type="password"
          autoComplete="new-password"
          value={confirm}
          onChange={(event) => setConfirm(event.target.value)}
        />
      </Field>
      <Button type="submit" size="lg" className="w-full" disabled={busy}>
        {busy ? <Spinner /> : <KeyRound className="h-4 w-4" />}
        {mode === "set" ? "Save password" : "Update password"}
      </Button>
    </form>
  );
}
