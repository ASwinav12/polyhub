"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { SessionLink } from "@/components/session-link";
import { usePathname } from "next/navigation";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { ChevronDown, LayoutDashboard, LogOut, Menu, Search, Shield, Upload, X } from "lucide-react";
import { Logo } from "@/components/layout/logo";
import { SearchDialog } from "@/components/layout/search-dialog";
import { ThemeToggle } from "@/components/layout/theme-toggle";
import { Avatar } from "@/components/ui/avatar";
import { buttonClasses } from "@/components/ui/button";
import { useAuth } from "@/components/auth-provider";
import { cn } from "@/lib/utils";

const NAV_LINKS = [
  { href: "/materials", label: "Materials" },
  { href: "/question-papers", label: "Papers" },
  { href: "/important-questions", label: "Important Qs" },
  { href: "/videos", label: "Videos" },
  { href: "/notifications", label: "Notifications" },
  { href: "/community", label: "Community" },
  { href: "/doubts", label: "Doubts" },
];

export function Navbar() {
  const pathname = usePathname();
  const { user, profile, isAdmin, signOut } = useAuth();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  // Reduced-motion users get the open and close states immediately, with no fade.
  const reduceMotion = useReducedMotion();

  // Both menus close on navigation. Adjusting the state while rendering the
  // new route does that without an effect that calls setState after commit.
  const [route, setRoute] = useState(pathname);
  if (route !== pathname) {
    setRoute(pathname);
    setMobileOpen(false);
    setMenuOpen(false);
  }

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setSearchOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (!menuOpen) return;
    const onClick = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) setMenuOpen(false);
    };
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, [menuOpen]);

  const isActive = (href: string) => pathname === href || pathname.startsWith(`${href}/`);

  return (
    <>
      <header className="sticky top-0 z-40 border-b border-line glass">
        <div className="container-page flex h-16 items-center gap-2">
          <Link href="/" className="rounded-lg" aria-label="PolyHub home">
            <Logo id="nav" />
          </Link>

          <nav className="ml-4 hidden flex-1 items-center gap-0.5 lg:flex" aria-label="Main navigation">
            {NAV_LINKS.map((link) => (
              <SessionLink
                key={link.href}
                href={link.href}
                className={cn(
                  "rounded-lg px-2.5 py-2 text-sm font-medium transition-colors",
                  isActive(link.href) ? "bg-surface-2 text-ink" : "text-muted hover:bg-surface-2/70 hover:text-ink",
                )}
              >
                {link.label}
              </SessionLink>
            ))}
          </nav>

          <div className="ml-auto flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              className="inline-flex h-9 items-center gap-2 rounded-xl px-2.5 text-muted transition-colors hover:bg-surface-2 hover:text-ink"
              aria-label="Search"
            >
              <Search className="h-4 w-4" />
              <span className="hidden rounded-md border border-line px-1.5 py-0.5 font-mono text-[10px] xl:inline">
                ⌘K
              </span>
            </button>
            <ThemeToggle />

            {user ? (
              <div className="relative" ref={menuRef}>
                <button
                  type="button"
                  onClick={() => setMenuOpen((open) => !open)}
                  className="inline-flex items-center gap-1.5 rounded-xl p-1 pr-2 transition-colors hover:bg-surface-2"
                  aria-expanded={menuOpen}
                  aria-haspopup="menu"
                  aria-label="Account menu"
                >
                  <Avatar name={profile?.display_name ?? user.email} size="sm" />
                  <ChevronDown className={cn("h-3.5 w-3.5 text-muted transition-transform", menuOpen && "rotate-180")} />
                </button>
                <AnimatePresence>
                  {menuOpen && (
                    <motion.div
                      role="menu"
                      initial={{ opacity: 0, y: 6, scale: 0.98 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, y: 6, scale: 0.98 }}
                      transition={{ duration: reduceMotion ? 0 : 0.15 }}
                      className="absolute right-0 mt-2 w-60 overflow-hidden rounded-xl border border-line bg-surface shadow-xl"
                    >
                      <div className="border-b border-line px-3.5 py-3">
                        <p className="truncate text-sm font-medium text-ink">{profile?.display_name ?? "Student"}</p>
                        <p className="truncate font-mono text-xs text-muted">@{profile?.username ?? "student"}</p>
                      </div>
                      <div className="p-1.5">
                        <SessionLink href="/dashboard" className="flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm text-ink hover:bg-surface-2">
                          <LayoutDashboard className="h-4 w-4 text-muted" /> Dashboard
                        </SessionLink>
                        <SessionLink href="/contribute" className="flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm text-ink hover:bg-surface-2">
                          <Upload className="h-4 w-4 text-muted" /> Contribute material
                        </SessionLink>
                        {isAdmin && (
                          <SessionLink href="/admin" className="flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm text-brand hover:bg-surface-2">
                            <Shield className="h-4 w-4" /> Admin dashboard
                          </SessionLink>
                        )}
                        <button
                          type="button"
                          onClick={() => void signOut()}
                          className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm text-danger hover:bg-surface-2"
                        >
                          <LogOut className="h-4 w-4" /> Sign out
                        </button>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            ) : (
              <div className="hidden items-center gap-1.5 sm:flex">
                <SessionLink href="/login" className={buttonClasses({ variant: "ghost", size: "sm" })}>
                  Sign in
                </SessionLink>
                <SessionLink href="/register" className={buttonClasses({ size: "sm" })}>
                  Get started
                </SessionLink>
              </div>
            )}

            <button
              type="button"
              onClick={() => setMobileOpen((open) => !open)}
              className="inline-flex h-9 w-9 items-center justify-center rounded-xl text-muted hover:bg-surface-2 hover:text-ink lg:hidden"
              aria-expanded={mobileOpen}
              aria-label="Toggle navigation menu"
            >
              {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
            </button>
          </div>
        </div>

        <AnimatePresence>
          {mobileOpen && (
            <motion.nav
              aria-label="Mobile navigation"
              // Transform and opacity only: the panel is laid out at its full
              // size and grows from its top edge, so no height is animated.
              initial={{ opacity: 0, scaleY: 0.96, y: -6 }}
              animate={{ opacity: 1, scaleY: 1, y: 0 }}
              exit={{ opacity: 0, scaleY: 0.96, y: -6 }}
              transition={{ duration: reduceMotion ? 0 : 0.2, ease: [0.22, 1, 0.36, 1] }}
              style={{ transformOrigin: "top" }}
              className="overflow-hidden border-t border-line bg-surface lg:hidden"
            >
              <div className="container-page flex flex-col gap-1 py-4">
                {NAV_LINKS.map((link) => (
                  <SessionLink
                    key={link.href}
                    href={link.href}
                    className={cn(
                      "rounded-xl px-3 py-2.5 text-base font-medium transition-colors",
                      isActive(link.href) ? "bg-surface-2 text-ink" : "text-muted hover:bg-surface-2 hover:text-ink",
                    )}
                  >
                    {link.label}
                  </SessionLink>
                ))}
                <div className="mt-3 flex flex-col gap-2 border-t border-line pt-4">
                  {user ? (
                    <>
                      <SessionLink href="/dashboard" className={buttonClasses({ variant: "secondary" })}>
                        Dashboard
                      </SessionLink>
                      <SessionLink href="/contribute" className={buttonClasses({ variant: "secondary" })}>
                        Contribute material
                      </SessionLink>
                      {isAdmin && (
                        <SessionLink href="/admin" className={buttonClasses({ variant: "secondary" })}>
                          Admin dashboard
                        </SessionLink>
                      )}
                      <button
                        type="button"
                        onClick={() => void signOut()}
                        className={buttonClasses({ variant: "danger" })}
                      >
                        Sign out
                      </button>
                    </>
                  ) : (
                    <>
                      <SessionLink href="/login" className={buttonClasses({ variant: "secondary" })}>
                        Sign in
                      </SessionLink>
                      <SessionLink href="/register" className={buttonClasses()}>
                        Get started
                      </SessionLink>
                    </>
                  )}
                </div>
              </div>
            </motion.nav>
          )}
        </AnimatePresence>
      </header>

      <SearchDialog open={searchOpen} onClose={() => setSearchOpen(false)} />
    </>
  );
}
