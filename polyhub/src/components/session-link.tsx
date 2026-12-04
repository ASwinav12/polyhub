"use client";

import Link from "next/link";
import type { MouseEventHandler, ReactNode } from "react";
import { useAuth } from "@/components/auth-provider";
import { MotionButton, type MotionButtonProps } from "@/components/motion/docker-motion";
import { buttonClasses } from "@/components/ui/button";
import { isAuthPage, isProtectedPath } from "@/lib/auth-routes";
import { cn } from "@/lib/utils";

/** True when the proxy answers `href` with a redirect for the current session. */
function useRedirectedForSession(href: string) {
  const { user } = useAuth();
  const path = href.split(/[?#]/)[0];
  return user ? isAuthPage(path) : isProtectedPath(path);
}

type SessionLinkProps = {
  href: string;
  className?: string;
  children: ReactNode;
  onClick?: MouseEventHandler<HTMLAnchorElement>;
  "aria-label"?: string;
};

/**
 * `next/link` for a route whose access depends on the session, or a plain
 * anchor when the proxy redirects that route for the current session (a
 * protected page while signed out, a sign-in page while signed in).
 *
 * The Next.js client follows a redirected RSC request and then replays it, so
 * the server renders twice for a single request. Its development server streams
 * the debug information for both renders through one channel: the browser logs
 * errors, and a refresh can fail to decode and fall back to a full page load.
 * A plain anchor lets the server answer with its redirect instead.
 *
 * The link variant never prefetches. A prefetch is sent in the background, so it
 * can reach the server after the session changed and be redirected; the click
 * still navigates on the client.
 */
export function SessionLink({ href, children, ...props }: SessionLinkProps) {
  const redirected = useRedirectedForSession(href);
  if (redirected) {
    return (
      <a href={href} {...props}>
        {children}
      </a>
    );
  }
  return (
    <Link href={href} prefetch={false} {...props}>
      {children}
    </Link>
  );
}

type SessionButtonProps = Pick<MotionButtonProps, "children" | "className" | "variant" | "size" | "aria-label"> & {
  href: string;
};

/** `MotionButton` with `href`, with the same fallback as `SessionLink`. */
export function SessionButton({ href, children, className, variant, size, "aria-label": ariaLabel }: SessionButtonProps) {
  const redirected = useRedirectedForSession(href);
  if (!redirected) {
    return (
      <MotionButton href={href} prefetch={false} className={className} variant={variant} size={size} aria-label={ariaLabel}>
        {children}
      </MotionButton>
    );
  }
  return (
    <a
      href={href}
      aria-label={ariaLabel}
      // Matches the -1px hover lift of MotionButton; the lift is off for
      // reduced-motion users, as it is there.
      className={buttonClasses({ variant, size, className: cn("hover:-translate-y-px motion-reduce:hover:translate-y-0", className) })}
    >
      {children}
    </a>
  );
}
