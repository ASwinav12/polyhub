/** Upstream endpoints, allowlist and fetch budgets for the SBTE scraper. */

export const DEFAULT_SBTE_LIST_URL = "https://www.sbte.kerala.gov.in/public/listNotif/all";

/**
 * Official Kerala technical-education portals. Both the listing URL and every
 * extracted attachment link must resolve to one of these hosts over HTTPS.
 * This blocks SSRF, open redirects and `javascript:`/`data:` URLs from
 * untrusted upstream HTML.
 */
export const ALLOWED_UPSTREAM_HOSTS = new Set([
  "sbte.kerala.gov.in",
  "www.sbte.kerala.gov.in",
  "beta.sbte.kerala.gov.in",
  "sitttrkerala.ac.in",
  "www.sitttrkerala.ac.in",
  "dtekerala.gov.in",
  "www.dtekerala.gov.in",
  "tekerala.org",
  "www.tekerala.org",
]);

export const FETCH_TIMEOUT_MS = 15_000;
export const MAX_HTML_BYTES = 2 * 1024 * 1024; // 2 MB
export const MAX_PAGES_HARD_LIMIT = 3;
export const MAX_ITEMS_PER_SYNC = 60;
/**
 * Circuit breaker: SBTE's Information Corner normally lists 20 rows on page 1.
 * Fewer than this means a maintenance page, WAF interstitial or markup redesign
 * rather than a genuinely empty board (SBTE archives go back years).
 */
export const MIN_EXPECTED_FIRST_PAGE_ITEMS = 3;
export const RETRY_DELAY_MS = 1_000;
export const BETWEEN_PAGES_DELAY_MS = 400;

export function defaultUserAgent() {
  const site = process.env.NEXT_PUBLIC_SITE_URL?.trim() || "https://github.com/ASwinav12/polyhub";
  return `PolyHub-NotificationSync/1.0 (+${site})`;
}

/**
 * Resolves `rawUrl` against `baseUrl` and returns a safe canonical HTTPS URL,
 * or `null` when the URL is not on an official allowlisted host.
 */
export function toSafeOfficialUrl(rawUrl: string | null | undefined, baseUrl?: string): string | null {
  const raw = rawUrl?.trim();
  if (!raw || raw.startsWith("#") || raw.toLowerCase().startsWith("javascript:")) return null;
  try {
    const url = new URL(raw, baseUrl);
    if (url.protocol === "http:" && ALLOWED_UPSTREAM_HOSTS.has(url.hostname.toLowerCase())) {
      url.protocol = "https:";
    }
    if (url.protocol !== "https:") return null;
    if (!ALLOWED_UPSTREAM_HOSTS.has(url.hostname.toLowerCase())) return null;
    if (url.username || url.password) return null;
    if (url.port && url.port !== "443") return null;
    url.hash = "";
    return url.toString();
  } catch {
    return null;
  }
}
