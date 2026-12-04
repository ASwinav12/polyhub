import { SessionLink } from "@/components/session-link";
import type { Metadata } from "next";
import { AuthShell, safeNextPath } from "@/components/auth/auth-shell";
import { RegisterForm } from "@/components/auth/register-form";
import { getCatalog, defaultCourseId } from "@/lib/queries";

export const metadata: Metadata = { title: "Create account" };
export const dynamic = "force-dynamic";

export default async function RegisterPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const next = safeNextPath(typeof sp.next === "string" ? sp.next : undefined);
  const catalog = await getCatalog();

  return (
    <AuthShell
      title="Create your account"
      subtitle="Free. No phone number required. Your email is never shown to other students."
      footer={
        <>
          Already have an account?{" "}
          <SessionLink href={`/login?next=${encodeURIComponent(next)}`} className="font-medium text-brand hover:underline">
            Sign in
          </SessionLink>
        </>
      }
    >
      <RegisterForm catalog={catalog} defaultCourseId={defaultCourseId(catalog)} next={next} />
    </AuthShell>
  );
}
