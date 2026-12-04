import type { ReactNode } from "react";
import Link from "next/link";
import { Logo } from "@/components/layout/logo";
import { isAuthPage } from "@/lib/auth-routes";

export function AuthShell({
  title,
  subtitle,
  children,
  footer,
}: {
  title: string;
  subtitle: string;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <div className="relative flex min-h-[calc(100vh-4rem)] items-center justify-center overflow-hidden py-12">
      <div className="grid-bg absolute inset-0" aria-hidden="true" />
      <div
        className="pointer-events-none absolute -top-32 left-1/2 h-96 w-[640px] -translate-x-1/2 rounded-full blur-[110px]"
        style={{ background: "var(--glow)" }}
        aria-hidden="true"
      />
      <div className="relative w-full max-w-md px-4">
        <div className="mb-6 flex justify-center">
          <Link href="/" aria-label="PolyHub home">
            <Logo id="auth" />
          </Link>
        </div>
        <div className="surface-card p-6 sm:p-8">
          <h1 className="text-2xl font-bold tracking-tight text-ink">{title}</h1>
          <p className="mt-1.5 text-sm text-muted">{subtitle}</p>
          <div className="mt-6">{children}</div>
        </div>
        {footer && <div className="mt-5 text-center text-sm text-muted">{footer}</div>}
      </div>
    </div>
  );
}

/** Only allows same-origin relative paths as a redirect target. */
export function safeNextPath(value: string | null | undefined, fallback = "/dashboard") {
  if (!value || !value.startsWith("/") || value.startsWith("//") || value.startsWith("/\\")) return fallback;
  // Signed-in users are redirected away from the sign-in pages, so never send them back there.
  if (isAuthPage(value.split(/[?#]/)[0])) return fallback;
  return value;
}
