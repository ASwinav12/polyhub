import {
  BETWEEN_PAGES_DELAY_MS,
  DEFAULT_SBTE_LIST_URL,
  FETCH_TIMEOUT_MS,
  MAX_HTML_BYTES,
  MAX_ITEMS_PER_SYNC,
  MAX_PAGES_HARD_LIMIT,
  MIN_EXPECTED_FIRST_PAGE_ITEMS,
  RETRY_DELAY_MS,
  defaultUserAgent,
  toSafeOfficialUrl,
} from "@/lib/sbte/config";
import { parseSbteNotificationsHtml, type SkippedSbteRow } from "@/lib/sbte/parse";
import type { NormalizedSbteItem } from "@/lib/sbte/shared";

export type SbteFetchErrorCode =
  | "invalid_source_url"
  | "upstream_timeout"
  | "upstream_unreachable"
  | "upstream_http_error"
  | "upstream_redirect_blocked"
  | "upstream_too_large"
  | "upstream_invalid_content"
  | "upstream_format_changed";

export class SbteFetchError extends Error {
  readonly code: SbteFetchErrorCode;
  readonly httpStatus?: number;

  constructor(code: SbteFetchErrorCode, message: string, httpStatus?: number) {
    super(message);
    this.name = "SbteFetchError";
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

export type FetchedSbteNotifications = {
  items: NormalizedSbteItem[];
  pagesFetched: number;
  candidateRows: number;
  skipped: SkippedSbteRow[];
  sourceUrl: string;
  attempts: number;
};

export function buildSbtePageUrl(baseUrl: string, page: number): string {
  const safe = toSafeOfficialUrl(baseUrl);
  if (!safe) {
    throw new SbteFetchError(
      "invalid_source_url",
      "SBTE_NOTIFICATIONS_URL must be an HTTPS URL on an allowlisted Kerala technical-education domain.",
    );
  }
  const url = new URL(safe);
  // `/public/listNotifIndx` renders page 1 without a query string; paginated
  // URLs live under `/public/listNotif/all?page=N`.
  if (/\/public\/listNotifIndx(\/|$)/.test(url.pathname)) {
    url.pathname = "/public/listNotif/all";
  }
  url.searchParams.set("page", String(page));
  return url.toString();
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function readHtmlWithCap(response: Response, maxBytes: number): Promise<string> {
  const declared = Number(response.headers.get("content-length") ?? 0);
  if (declared > maxBytes) {
    await response.body?.cancel().catch(() => undefined);
    throw new SbteFetchError("upstream_too_large", `Upstream response exceeds ${maxBytes} bytes.`);
  }
  if (!response.body) {
    const text = await response.text();
    if (new TextEncoder().encode(text).byteLength > maxBytes) {
      throw new SbteFetchError("upstream_too_large", `Upstream response exceeds ${maxBytes} bytes.`);
    }
    return text;
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new SbteFetchError("upstream_too_large", `Upstream response exceeds ${maxBytes} bytes.`);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder("utf-8").decode(merged);
}

function retryAfterMs(response: Response): number {
  const header = response.headers.get("retry-after");
  const seconds = header ? Number(header) : NaN;
  if (Number.isFinite(seconds) && seconds > 0) return Math.min(seconds * 1000, 3_000);
  return RETRY_DELAY_MS;
}

async function fetchPageHtml(
  url: string,
  fetchImpl: typeof fetch,
  userAgent: string,
): Promise<{ html: string; attempts: number }> {
  let lastError: SbteFetchError | null = null;

  for (let attempt = 1; attempt <= 2; attempt += 1) {
    let response: Response;
    try {
      response = await fetchImpl(url, {
        method: "GET",
        redirect: "follow",
        cache: "no-store",
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        headers: {
          "User-Agent": userAgent,
          Accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.1",
          "Accept-Language": "en-IN,en;q=0.9",
        },
      });
    } catch (error) {
      const timedOut =
        error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
      lastError = new SbteFetchError(
        timedOut ? "upstream_timeout" : "upstream_unreachable",
        timedOut ? `SBTE Kerala did not respond within ${FETCH_TIMEOUT_MS / 1000}s.` : "Could not reach SBTE Kerala.",
      );
      if (attempt < 2) await sleep(RETRY_DELAY_MS);
      continue;
    }

    if (!response.ok) {
      const retryable = response.status === 429 || response.status >= 500;
      lastError = new SbteFetchError(
        "upstream_http_error",
        `SBTE Kerala returned HTTP ${response.status}.`,
        response.status,
      );
      if (retryable && attempt < 2) {
        await sleep(retryAfterMs(response));
        continue;
      }
      throw lastError;
    }

    if (response.url && !toSafeOfficialUrl(response.url)) {
      throw new SbteFetchError("upstream_redirect_blocked", "SBTE Kerala redirected to a non-allowlisted host.");
    }

    const contentType = (response.headers.get("content-type") ?? "").toLowerCase();
    const html = await readHtmlWithCap(response, MAX_HTML_BYTES);
    if (contentType && !contentType.includes("html") && !contentType.includes("text/plain")) {
      throw new SbteFetchError("upstream_invalid_content", `Unexpected upstream content-type: ${contentType}`);
    }
    if (!/<\s*(?:!doctype|html|table|tr|body|div)\b/i.test(html)) {
      throw new SbteFetchError("upstream_invalid_content", "Upstream response did not contain HTML.");
    }
    return { html, attempts: attempt };
  }

  throw lastError ?? new SbteFetchError("upstream_unreachable", "Could not reach SBTE Kerala.");
}

/**
 * Fetches the newest announcements from SBTE Kerala politely (1 page by default,
 * 15s timeout, one retry on transient failures, 2 MB cap). Throws SbteFetchError
 * with `upstream_format_changed` when page 1 parses fewer rows than expected so
 * callers never record a healthy sync against a redesigned or WAF-blocked page.
 */
export async function fetchSbteNotifications(options?: {
  maxPages?: number;
  listUrl?: string;
  userAgent?: string;
  fetchImpl?: typeof fetch;
}): Promise<FetchedSbteNotifications> {
  const baseUrl = options?.listUrl?.trim() || process.env.SBTE_NOTIFICATIONS_URL?.trim() || DEFAULT_SBTE_LIST_URL;
  const maxPages = Math.min(Math.max(1, Math.floor(options?.maxPages ?? 1)), MAX_PAGES_HARD_LIMIT);
  const fetchImpl = options?.fetchImpl ?? fetch;
  const userAgent = options?.userAgent?.trim() || process.env.SBTE_SYNC_USER_AGENT?.trim() || defaultUserAgent();

  // Validate before any network I/O.
  buildSbtePageUrl(baseUrl, 1);

  const items: NormalizedSbteItem[] = [];
  const skipped: SkippedSbteRow[] = [];
  const seenIds = new Set<string>();
  const seenTitleDates = new Set<string>();
  let candidateRows = 0;
  let pagesFetched = 0;
  let totalAttempts = 0;

  for (let page = 1; page <= maxPages; page += 1) {
    const pageUrl = buildSbtePageUrl(baseUrl, page);
    if (page > 1) await sleep(BETWEEN_PAGES_DELAY_MS);
    const { html, attempts } = await fetchPageHtml(pageUrl, fetchImpl, userAgent);
    totalAttempts += attempts;
    const parsed = parseSbteNotificationsHtml(html, pageUrl);
    pagesFetched += 1;
    candidateRows += parsed.candidateRows;
    skipped.push(...parsed.skipped);

    if (page === 1 && parsed.items.length < MIN_EXPECTED_FIRST_PAGE_ITEMS) {
      throw new SbteFetchError(
        "upstream_format_changed",
        `Expected at least ${MIN_EXPECTED_FIRST_PAGE_ITEMS} announcements on SBTE page 1, parsed ${parsed.items.length} (candidate rows: ${parsed.candidateRows}). The page layout may have changed; existing notifications were left untouched.`,
      );
    }

    for (const item of parsed.items) {
      const titleDate = `${item.fullTitle.toLowerCase()}|${item.publishedOn ?? ""}`;
      if (seenIds.has(item.externalId) || seenTitleDates.has(titleDate)) continue;
      seenIds.add(item.externalId);
      seenTitleDates.add(titleDate);
      items.push(item);
      if (items.length >= MAX_ITEMS_PER_SYNC) break;
    }

    // An incomplete later page means we reached the end of the archive.
    if (page > 1 && parsed.items.length < 10) break;
    if (items.length >= MAX_ITEMS_PER_SYNC) break;
  }

  items.sort((a, b) => (b.publishedOn ?? "").localeCompare(a.publishedOn ?? ""));
  return {
    items,
    pagesFetched,
    candidateRows,
    skipped,
    sourceUrl: buildSbtePageUrl(baseUrl, 1),
    attempts: totalAttempts,
  };
}
