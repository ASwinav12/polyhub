import type { Metadata } from "next";
import Link from "next/link";
import { AuthShell } from "@/components/auth/auth-shell";
import { ResetPasswordForm } from "@/components/auth/reset-password-form";
import { Alert } from "@/components/ui/feedback";
import { getCurrentUser } from "@/lib/auth";

export const metadata: Metadata = { title: "Choose a new password" };

export default async function ResetPasswordPage() {
  // The reset link signs the user in for a short time. Without that session
  // there is nothing to update, so the page explains how to get a new link.
  const user = await getCurrentUser();

  return (
    <AuthShell
      title="Choose a new password"
      subtitle={
        user
          ? "You are signed in through the reset link. Set a new password below."
          : "Open the link in your password reset email to choose a new password."
      }
      footer={
        user ? undefined : (
          <Link href="/forgot-password" className="font-medium text-brand hover:underline">
            Send a new reset link
          </Link>
        )
      }
    >
      {user ? (
        <ResetPasswordForm />
      ) : (
        <Alert variant="info">
          This page only works through the link in a password reset email. The link signs you in briefly so you can set a
          new password.
        </Alert>
      )}
    </AuthShell>
  );
}
