import { SessionLink } from "@/components/session-link";
import { Logo } from "@/components/layout/logo";
import { siteConfig } from "@/lib/constants";

const COLUMNS = [
  {
    title: "Learn",
    links: [
      { href: "/materials", label: "Study Materials" },
      { href: "/question-papers", label: "Question Papers" },
      { href: "/important-questions", label: "Important Questions" },
      { href: "/videos", label: "Video Learning Hub" },
    ],
  },
  {
    title: "Connect",
    links: [
      { href: "/community", label: "Discussion Rooms" },
      { href: "/doubts", label: "Doubt Forum" },
      { href: "/notifications", label: "University Notifications" },
    ],
  },
  {
    title: "Account",
    links: [
      { href: "/register", label: "Create account" },
      { href: "/login", label: "Sign in" },
      { href: "/dashboard", label: "Student Dashboard" },
      { href: "/contribute", label: "Contribute" },
    ],
  },
  {
    title: "Trust",
    links: [
      { href: "/privacy", label: "Privacy" },
      { href: "/terms", label: "Terms" },
    ],
  },
];

export function Footer() {
  return (
    <footer className="border-t border-line bg-bg-2">
      <div className="container-page grid gap-10 py-14 md:grid-cols-2 lg:grid-cols-6">
        <div className="lg:col-span-2">
          <Logo id="footer" />
          <p className="mt-4 max-w-sm text-sm leading-relaxed text-muted">{siteConfig.description}</p>
          <p className="mt-4 font-mono text-xs text-muted">
            {siteConfig.tagline} · {siteConfig.region}
          </p>
        </div>
        {COLUMNS.map((column) => (
          <div key={column.title}>
            <h3 className="font-mono text-xs font-semibold tracking-[0.16em] uppercase text-ink">{column.title}</h3>
            <ul className="mt-4 space-y-2.5">
              {column.links.map((link) => (
                <li key={link.href}>
                  <SessionLink href={link.href} className="text-sm text-muted transition-colors hover:text-ink">
                    {link.label}
                  </SessionLink>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      <div className="border-t border-line">
        <div className="container-page flex flex-col gap-2 py-5 text-xs text-muted sm:flex-row sm:items-center sm:justify-between">
          <p>
            © {new Date().getFullYear()} {siteConfig.name}. Built for students. No ads, no payments, no private messaging.
          </p>
          <p>Notifications are published by verified administrators with a link to the original source.</p>
        </div>
      </div>
    </footer>
  );
}
