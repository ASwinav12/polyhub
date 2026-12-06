import {
  INGESTION_FETCH_TIMEOUT_MS,
  INGESTION_RETRY_DELAY_MS,
  MAX_INGESTION_PDF_BYTES,
  MAX_REDIRECT_HOPS,
  crawlDelayForHost,
  defaultIngestionUserAgent,
  toSafeIngestionUrl,
  type IngestionSourceId,
} from "@/lib/ingestion/config";
import type { IngestionCandidate } from "@/lib/ingestion/shared";

export type IngestionFetchErrorCode =
  | "invalid_source_url"
  | "upstream_timeout"
  | "upstream_unreachable"
  | "upstream_http_error"
  | "upstream_redirect_blocked"
  | "too_large"
  | "empty_file"
  | "not_pdf"
  | "hash_mismatch"
  | "invalid_content";

export class IngestionFetchError extends Error {
  readonly code: IngestionFetchErrorCode;
  readonly httpStatus?: number;

  constructor(code: IngestionFetchErrorCode, message: string, httpStatus?: number) {
    super(message);
    this.name = "IngestionFetchError";
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export type PoliteFetcherOptions = {
  fetchImpl?: typeof fetch;
  userAgent?: string;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  timeoutMs?: number;
  /** Optional read-only token used exclusively for api.github.com requests. */
  githubToken?: string;
};

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const copy = bytes.slice();
  const digest = await crypto.subtle.digest("SHA-256", copy.buffer as ArrayBuffer);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function hasPdfMagic(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 5) return false;
  const magic = [0x25, 0x50, 0x44, 0x46]; // %PDF
  if (!magic.every((byte, index) => bytes[index] === byte)) return false;
  const head = new TextDecoder("latin1").decode(bytes.subarray(0, Math.min(512, bytes.byteLength)));
  if (/<\s*(?:!doctype|html|body)\b/i.test(head)) return false;
  return true;
}

async function readBodyWithCap(response: Response, maxBytes: number): Promise<Uint8Array> {
  const declared = Number(response.headers.get("content-length") ?? 0);
  if (Number.isFinite(declared) && declared > maxBytes) {
    await response.body?.cancel().catch(() => undefined);
    throw new IngestionFetchError("too_large", `Response exceeds the ${maxBytes}-byte limit.`);
  }
  if (!response.body) {
    const buffer = new Uint8Array(await response.arrayBuffer());
    if (buffer.byteLength > maxBytes) {
      throw new IngestionFetchError("too_large", `Response exceeds the ${maxBytes}-byte limit.`);
    }
    return buffer;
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
        throw new IngestionFetchError("too_large", `Response exceeds the ${maxBytes}-byte limit.`);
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
  return merged;
}

function retryAfterMs(response: Response, fallback: number): number {
  const header = response.headers.get("retry-after");
  if (header) {
    const seconds = Number(header);
    if (Number.isFinite(seconds) && seconds > 0) return Math.min(seconds * 1000, 5_000);
    const date = Date.parse(header);
    if (!Number.isNaN(date)) return Math.min(Math.max(0, date - Date.now()), 5_000);
  }
  return fallback;
}

/**
 * Host-aware HTTP client for verified educational sources. Serialises requests
 * per host with the source's crawl delay, validates every redirect hop against
 * the allowlist, caps streamed bytes, and retries transient failures once.
 */
export class PoliteFetcher {
  private readonly fetchImpl: typeof fetch;
  private readonly userAgent: string;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly now: () => number;
  private readonly timeoutMs: number;
  private readonly githubToken: string | null;
  private readonly lastRequestByHost = new Map<string, number>();

  constructor(options: PoliteFetcherOptions = {}) {
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.userAgent = options.userAgent?.trim() || process.env.INGESTION_USER_AGENT?.trim() || defaultIngestionUserAgent();
    this.sleep = options.sleep ?? defaultSleep;
    this.now = options.now ?? (() => Date.now());
    this.timeoutMs = options.timeoutMs ?? INGESTION_FETCH_TIMEOUT_MS;
    this.githubToken = options.githubToken?.trim() || process.env.GITHUB_TOKEN?.trim() || null;
  }

  private async waitForHost(url: string) {
    const host = new URL(url).hostname.toLowerCase();
    const delay = crawlDelayForHost(url);
    const last = this.lastRequestByHost.get(host);
    if (last !== undefined) {
      const wait = delay - (this.now() - last);
      if (wait > 0) await this.sleep(wait);
    }
    this.lastRequestByHost.set(host, this.now());
  }

  private async requestOnce(
    url: string,
    source: IngestionSourceId,
    accept: string,
    extraHeaders: Record<string, string> = {},
  ): Promise<{ response: Response; finalUrl: string }> {
    let currentUrl = toSafeIngestionUrl(url, undefined, source);
    if (!currentUrl) {
      throw new IngestionFetchError("invalid_source_url", `URL is not on the ${source} allowlist: ${url}`);
    }

    for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop += 1) {
      await this.waitForHost(currentUrl);
      let response: Response;
      try {
        response = await this.fetchImpl(currentUrl, {
          method: "GET",
          redirect: "manual",
          cache: "no-store",
          signal: AbortSignal.timeout(this.timeoutMs),
          headers: {
            "User-Agent": this.userAgent,
            Accept: accept,
            "Accept-Language": "en-IN,en;q=0.9",
            ...extraHeaders,
            // Optional read-only GitHub token raises api.github.com quota from
            // 60/hr (shared Vercel NAT IP) to 5,000/hr. NEVER sent to any other
            // host, and recomputed per hop so redirects cannot leak it.
            ...(this.githubToken && new URL(currentUrl).hostname.toLowerCase() === "api.github.com"
              ? { Authorization: `Bearer ${this.githubToken}` }
              : {}),
          },
        });
      } catch (error) {
        const timedOut = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
        throw new IngestionFetchError(
          timedOut ? "upstream_timeout" : "upstream_unreachable",
          timedOut ? `Upstream did not respond within ${this.timeoutMs / 1000}s.` : "Could not reach upstream host.",
        );
      }

      if ([301, 302, 303, 307, 308].includes(response.status)) {
        const location = response.headers.get("location");
        await response.body?.cancel().catch(() => undefined);
        const next = toSafeIngestionUrl(location, currentUrl, source);
        if (!next) {
          throw new IngestionFetchError(
            "upstream_redirect_blocked",
            `Redirect to a non-allowlisted URL was blocked (${location ?? "missing Location"}).`,
            response.status,
          );
        }
        if (hop === MAX_REDIRECT_HOPS) {
          throw new IngestionFetchError("upstream_redirect_blocked", "Too many redirects.", response.status);
        }
        currentUrl = next;
        continue;
      }

      return { response, finalUrl: currentUrl };
    }

    throw new IngestionFetchError("upstream_redirect_blocked", "Too many redirects.");
  }

  private async fetchBytes(
    url: string,
    options: {
      source: IngestionSourceId;
      accept: string;
      maxBytes: number;
      extraHeaders?: Record<string, string>;
    },
  ): Promise<{ bytes: Uint8Array; finalUrl: string; attempts: number; contentType: string }> {
    let lastError: IngestionFetchError | null = null;

    for (let attempt = 1; attempt <= 2; attempt += 1) {
      try {
        const { response, finalUrl } = await this.requestOnce(url, options.source, options.accept, options.extraHeaders);
        if (!response.ok) {
          const retryable = response.status === 429 || response.status === 408 || response.status >= 500;
          const error = new IngestionFetchError(
            "upstream_http_error",
            `Upstream returned HTTP ${response.status}.`,
            response.status,
          );
          await response.body?.cancel().catch(() => undefined);
          if (retryable && attempt < 2) {
            lastError = error;
            await this.sleep(retryAfterMs(response, INGESTION_RETRY_DELAY_MS));
            continue;
          }
          throw error;
        }
        const contentType = (response.headers.get("content-type") ?? "").toLowerCase();
        const bytes = await readBodyWithCap(response, options.maxBytes);
        return { bytes, finalUrl, attempts: attempt, contentType };
      } catch (error) {
        const fetchError =
          error instanceof IngestionFetchError
            ? error
            : new IngestionFetchError("upstream_unreachable", "Network read failed.");
        // Deterministic validation errors must never be retried.
        if (["too_large", "invalid_source_url", "upstream_redirect_blocked", "not_pdf", "hash_mismatch"].includes(fetchError.code)) {
          throw fetchError;
        }
        lastError = fetchError;
        if (attempt < 2) await this.sleep(INGESTION_RETRY_DELAY_MS);
      }
    }

    throw lastError ?? new IngestionFetchError("upstream_unreachable", "Could not reach upstream host.");
  }

  async fetchHtml(url: string, source: IngestionSourceId, maxBytes: number): Promise<{ html: string; finalUrl: string }> {
    const { bytes, contentType } = await this.fetchBytes(url, {
      source,
      accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.1",
      maxBytes,
    });
    const html = new TextDecoder("utf-8").decode(bytes);
    if (contentType && !contentType.includes("html") && !contentType.includes("text/plain")) {
      throw new IngestionFetchError("invalid_content", `Expected HTML but received ${contentType}.`);
    }
    if (!/<\s*(?:!doctype|html|head|body|table|div|a)\b/i.test(html)) {
      throw new IngestionFetchError("invalid_content", "Response did not contain HTML markup.");
    }
    return { html, finalUrl: url };
  }

  async fetchJson<T = unknown>(url: string, source: IngestionSourceId, maxBytes: number): Promise<T> {
    const { bytes } = await this.fetchBytes(url, {
      source,
      accept: "application/vnd.github.raw+json,application/json;q=0.9,*/*;q=0.1",
      maxBytes,
    });
    try {
      return JSON.parse(new TextDecoder("utf-8").decode(bytes)) as T;
    } catch {
      throw new IngestionFetchError("invalid_content", "Response was not valid JSON.");
    }
  }

  async fetchPdf(
    candidate: IngestionCandidate,
  ): Promise<{ bytes: Uint8Array; fileHash: string; finalUrl: string; attempts: number }> {
    if (candidate.expectedBytes && candidate.expectedBytes > MAX_INGESTION_PDF_BYTES) {
      throw new IngestionFetchError("too_large", "Manifest-declared size exceeds 10 MiB.");
    }
    const { bytes, finalUrl, attempts } = await this.fetchBytes(candidate.sourceUrl, {
      source: candidate.source,
      accept: "application/pdf,application/octet-stream;q=0.9,*/*;q=0.1",
      maxBytes: MAX_INGESTION_PDF_BYTES,
      extraHeaders:
        new URL(candidate.sourceUrl).hostname === "api.github.com"
          ? { Accept: "application/vnd.github.raw+json" }
          : {},
    });
    if (bytes.byteLength === 0) throw new IngestionFetchError("empty_file", "Upstream returned an empty file.");
    if (!hasPdfMagic(bytes)) {
      throw new IngestionFetchError(
        "not_pdf",
        "Response failed %PDF magic-byte validation (possible HTML error/login redirect).",
      );
    }
    const fileHash = await sha256Hex(bytes);
    if (candidate.expectedSha256 && fileHash !== candidate.expectedSha256.toLowerCase()) {
      throw new IngestionFetchError("hash_mismatch", "Downloaded PDF SHA-256 does not match the pinned manifest hash.");
    }
    return { bytes, fileHash, finalUrl, attempts };
  }
}
