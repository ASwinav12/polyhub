import type { Metadata, Viewport } from "next";
import "@fontsource-variable/inter";
import "@fontsource-variable/space-grotesk";
import "@fontsource-variable/jetbrains-mono";
import "./globals.css";
import { ThemeProvider } from "next-themes";
import { AuthProvider } from "@/components/auth-provider";
import { Footer } from "@/components/layout/footer";
import { HydrationMarker } from "@/components/layout/hydration-marker";
import { Navbar } from "@/components/layout/navbar";
import { NoScriptNotice } from "@/components/layout/noscript-notice";
import { PageViewTracker } from "@/components/layout/page-view-tracker";
import { MotionBootstrap } from "@/components/motion/motion-bootstrap";
import { MotionProvider } from "@/components/motion/docker-motion";
import { ToastProvider } from "@/components/ui/toast";
import { siteConfig } from "@/lib/constants";
import { getCurrentProfile } from "@/lib/auth";

export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000"),
  title: {
    default: `${siteConfig.name} — ${siteConfig.tagline}`,
    template: `%s · ${siteConfig.name}`,
  },
  description: siteConfig.description,
  applicationName: siteConfig.name,
  openGraph: {
    title: `${siteConfig.name} — ${siteConfig.tagline}`,
    description: siteConfig.description,
    type: "website",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f6f8fc" },
    { media: "(prefers-color-scheme: dark)", color: "#09090b" },
  ],
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const { user, profile, role } = await getCurrentProfile();

  return (
    // data-scroll-behavior lets Next.js disable smooth scrolling for its
    // scroll-to-top on route changes, so navigation stays instant while
    // in-page anchor links keep scrolling smoothly.
    <html lang="en" data-scroll-behavior="smooth" suppressHydrationWarning>
      <body className="flex min-h-screen flex-col">
        <MotionBootstrap />
        <MotionProvider>
          <ThemeProvider attribute="class" defaultTheme="dark" disableTransitionOnChange>
            <ToastProvider>
              <AuthProvider initialUser={user} initialProfile={profile} initialRole={role}>
                <a
                  href="#main-content"
                  className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[200] focus:rounded-lg focus:bg-brand focus:px-3 focus:py-2 focus:text-sm focus:text-brand-ink"
                >
                  Skip to content
                </a>
                {/* First in the body, so it is announced before anything else when scripts cannot run. */}
                <NoScriptNotice />
                <Navbar />
                <main id="main-content" className="flex-1">
                  {children}
                </main>
                <Footer />
                <PageViewTracker />
                <HydrationMarker />
              </AuthProvider>
            </ToastProvider>
          </ThemeProvider>
        </MotionProvider>
      </body>
    </html>
  );
}
