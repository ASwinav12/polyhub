import type { Metadata } from "next";
import Link from "next/link";
import { AuthShell } from "@/components/auth/auth-shell";
import { ResetPasswordForm } from "@/components/auth/reset-password-form";
import { Alert } from "@/components/ui/feedback";
import { getCurrentUser } from "@/lib/auth";

export const metadata: Metadata = { title: "Set your password" };
export const dynamic = "force-dynamic";

export default async function SetPasswordPage() {
  const user = await getCurrentUser();

  return (
    <AuthShell
      title="Set your password"
      subtitle={
        user
          ? "Create a password so you can sign in to your account anytime."
          : "Open your invitation link to create a password for your account."
      }
      footer={
        user ? undefined : (
          <Link href="/login" className="font-medium text-brand hover:underline">
            Back to sign in
          </Link>
        )
      }
    >
      {user ? (
        <ResetPasswordForm mode="set" />
      ) : (
        <Alert variant="info">
          This page only works after opening your invitation link, which signs you in briefly so you can set your password.
        </Alert>
      )}
    </AuthShell>
  );
}
