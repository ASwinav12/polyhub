import { siteConfig } from "@/lib/constants";

/**
 * Styles for visitors whose browser has JavaScript disabled. The browser only
 * renders the contents of <noscript> in that case, so none of this can affect
 * a normal (scripted) visit.
 *
 * Why it is needed: the App Router renders the loading fallback first and
 * streams the real page into hidden containers, then swaps them in with a
 * script. Without scripts the swap never runs and the page stays on its
 * skeleton, so the styles below reveal the streamed page instead.
 */
const NO_JS_CSS = `
noscript { display: contents; }

@layer base {
  /* Show the containers React streamed the page into. Tailwind's preflight
     hides [hidden] with !important in this same layer, so the selector has to
     be more specific and the rule has to live in the layer as well. */
  div[id^="S:"][hidden] { display: block !important; }

  /* The loading fallback can never resolve, and the footer would come before
     the page content in the DOM. Hide both, but only when a streamed container
     is really there, so a future change to the markup degrades to the notice
     plus the skeleton rather than to a blank page. */
  body:has(div[id^="S:"]) > main { flex: 0 0 auto !important; }
  body:has(div[id^="S:"]) > main > * { display: none !important; }
  body:has(div[id^="S:"]) > footer { display: none !important; }

  /* Elements that animate in must be readable without the client bundle. */
  [data-reveal], [data-motion], [data-parallax] {
    opacity: 1 !important;
    transform: none !important;
  }
}
`;

/** Public pages a visitor can still open while JavaScript is off. */
const SECTIONS = [
  { href: "/materials", label: "Study materials" },
  { href: "/question-papers", label: "Question papers" },
  { href: "/important-questions", label: "Important questions" },
  { href: "/videos", label: "Video learning" },
  { href: "/notifications", label: "Notifications" },
  { href: "/privacy", label: "Privacy" },
  { href: "/terms", label: "Terms" },
];

/**
 * Notice shown only when JavaScript is disabled.
 *
 * It explains that the page could not finish loading, how to turn JavaScript
 * back on, and where to go next. It is a server component with no client
 * JavaScript of its own, and it uses plain anchors so the links work without
 * scripts. The footer is hidden in this mode (see NO_JS_CSS), so the notice
 * also carries the main navigation.
 */
export function NoScriptNotice() {
  return (
    <>
      <noscript>
        <style dangerouslySetInnerHTML={{ __html: NO_JS_CSS }} />
      </noscript>
      <noscript>
        <section aria-labelledby="no-js-heading" className="border-b border-line bg-surface px-4 py-6 sm:px-6">
          <div className="mx-auto max-w-3xl">
            <p className="eyebrow">JavaScript is off</p>
            <h2 id="no-js-heading" className="mt-2 text-xl font-bold text-ink">
              This page needs JavaScript to finish loading
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-muted">
              {siteConfig.name} loads each page in the background and then swaps it in, which only works when JavaScript is
              enabled. You can keep reading the pages on this site, but signing in, search, filters, uploads and discussions
              will not work.
            </p>
            <details className="mt-4 rounded-xl border border-line bg-surface-2 px-4 py-3">
              <summary className="cursor-pointer text-sm font-medium text-ink">How to turn JavaScript back on</summary>
              <ol className="mt-3 list-decimal space-y-2 pl-5 text-sm leading-relaxed text-muted">
                <li>
                  Open the permissions for this site: select the icon at the left of the address bar, or open the browser&apos;s
                  Settings and look under Privacy &amp; Security or Site permissions.
                </li>
                <li>Set JavaScript (some browsers call it &ldquo;Scripts&rdquo;) to Allow.</li>
                <li>Reload this page.</li>
              </ol>
            </details>
            <nav aria-label="Main sections" className="mt-4">
              <ul className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
                {SECTIONS.map((section) => (
                  <li key={section.href}>
                    {/* A plain anchor on purpose: it has to work without JavaScript. */}
                    {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
                    <a href={section.href} className="font-medium text-brand underline underline-offset-4 hover:no-underline">
                      {section.label}
                    </a>
                  </li>
                ))}
              </ul>
            </nav>
            <p className="mt-4 text-sm leading-relaxed text-muted">
              Still stuck? Try another browser, or ask your college&apos;s {siteConfig.name} administrator for help.
            </p>
          </div>
        </section>
      </noscript>
    </>
  );
}
