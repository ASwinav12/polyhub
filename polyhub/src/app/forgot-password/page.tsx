import { SessionLink } from "@/components/session-link";
import type { Metadata } from "next";
import { AuthShell } from "@/components/auth/auth-shell";
import { ForgotPasswordForm } from "@/components/auth/forgot-password-form";

export const metadata: Metadata = { title: "Reset password" };

export default function ForgotPasswordPage() {
  return (
    <AuthShell
      title="Reset your password"
      subtitle="Enter the email you signed up with and we will send a reset link."
      footer={
        <SessionLink href="/login" className="font-medium text-brand hover:underline">
          Back to sign in
        </SessionLink>
      }
    >
      <ForgotPasswordForm />
    </AuthShell>
  );
}
