import { SessionLink } from "@/components/session-link";
import type { Metadata } from "next";
import { AuthShell, safeNextPath } from "@/components/auth/auth-shell";
import { LoginForm } from "@/components/auth/login-form";

export const metadata: Metadata = { title: "Sign in" };

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const next = safeNextPath(typeof sp.next === "string" ? sp.next : undefined);
  const message = typeof sp.message === "string" ? sp.message : undefined;

  return (
    <AuthShell
      title="Welcome back"
      subtitle="Sign in to upload materials, join discussions and ask doubts."
      footer={
        <>
          New here?{" "}
          <SessionLink href={`/register?next=${encodeURIComponent(next)}`} className="font-medium text-brand hover:underline">
            Create a free account
          </SessionLink>
        </>
      }
    >
      <LoginForm next={next} message={message} />
    </AuthShell>
  );
}
