import { MAX_FILE_SIZE_BYTES } from "@/lib/constants";

export type IngestionSourceId = "nss_pandalam" | "wptc_kayamkulam" | "polypmna_notes";

export type IngestionSourceConfig = {
  id: IngestionSourceId;
  label: string;
  institution: string;
  indexUrl: string;
  kind: "question_papers" | "study_notes";
  /** robots.txt Crawl-delay where declared, otherwise a polite conservative delay. */
  crawlDelayMs: number;
  minExpectedCandidates: number;
};

export const INGESTION_SOURCES: Record<IngestionSourceId, IngestionSourceConfig> = {
  nss_pandalam: {
    id: "nss_pandalam",
    label: "NSS Polytechnic Pandalam — Papers",
    institution: "NSS Polytechnic, Pandalam",
    indexUrl: "https://nsspolytechnic.ac.in/questions.php",
    kind: "question_papers",
    crawlDelayMs: 1_500,
    minExpectedCandidates: 80,
  },
  wptc_kayamkulam: {
    id: "wptc_kayamkulam",
    label: "WPTC Kayamkulam — Papers",
    institution: "WPTC Kayamkulam",
    indexUrl: "https://wptckylm.org/prevQuestions.php",
    kind: "question_papers",
    // https://wptckylm.org/robots.txt declares `Crawl-delay: 10`.
    crawlDelayMs: 10_000,
    minExpectedCandidates: 3,
  },
  polypmna_notes: {
    id: "polypmna_notes",
    label: "POLY PMNA (GPTC Perinthalmanna) — Rev 2021 Notes",
    institution: "POLY PMNA Study Hub",
    indexUrl: "https://api.github.com/repos/nandurpm/poly-pmna-pdf-files/contents/manifests/notes-2021.json?ref=main",
    kind: "study_notes",
    crawlDelayMs: 800,
    minExpectedCandidates: 40,
  },
};

export const INGESTION_SOURCE_IDS = Object.keys(INGESTION_SOURCES) as IngestionSourceId[];

export function isIngestionSourceId(value: string | null | undefined): value is IngestionSourceId {
  return Boolean(value && value in INGESTION_SOURCES);
}

export const POLY_PMNA_REPO = "nandurpm/poly-pmna-pdf-files";
export const POLY_PMNA_MANIFEST_PATH = "manifests/notes-2021.json";
/**
 * `manifest.sourceCommit` belongs to the upstream website repo, NOT the PDF repo.
 * We resolve the immutable PDF-repo commit that last published the manifest so
 * PDF URLs are pinned to a commit that actually contains them.
 */
export const POLY_PMNA_COMMITS_QUERY = `?path=${POLY_PMNA_MANIFEST_PATH}&sha=main&per_page=1`;
export const POLY_PMNA_COMMITS_URL = `https://api.github.com/repos/${POLY_PMNA_REPO}/commits${POLY_PMNA_COMMITS_QUERY}`;
export const COMMIT_SHA_PATTERN = /^[a-f0-9]{40}$/;

export const INGESTION_FETCH_TIMEOUT_MS = 20_000;
export const INGESTION_RETRY_DELAY_MS = 1_500;
export const MAX_INGESTION_HTML_BYTES = 2 * 1024 * 1024;
export const MAX_INGESTION_MANIFEST_BYTES = 4 * 1024 * 1024;
export const MAX_INGESTION_PDF_BYTES = MAX_FILE_SIZE_BYTES; // 10 MiB, same as student uploads
export const MAX_REDIRECT_HOPS = 3;
export const DEFAULT_BATCH_LIMIT = 4;
export const MAX_BATCH_LIMIT = 8;
export const MAX_CANDIDATES_PER_PLAN = 600;
/** Stop starting new PDF downloads after this elapsed budget so maxDuration=60 routes finish cleanly. */
export const INGESTION_TIME_BUDGET_MS = 46_000;

export function defaultIngestionUserAgent() {
  const site = process.env.NEXT_PUBLIC_SITE_URL?.trim() || "https://github.com/ASwinav12/polyhub";
  return `PolyHub-ResourceIngestion/1.0 (+${site})`;
}

type HostRule = {
  source: IngestionSourceId;
  allowedPath: (pathname: string) => boolean;
  allowedQuery?: (pathname: string, search: string) => boolean;
};

const HOST_RULES: Record<string, HostRule> = {
  "nsspolytechnic.ac.in": {
    source: "nss_pandalam",
    allowedPath: (p) => p === "/questions.php" || p.startsWith("/pdf/questions/"),
  },
  "www.nsspolytechnic.ac.in": {
    source: "nss_pandalam",
    allowedPath: (p) => p === "/questions.php" || p.startsWith("/pdf/questions/"),
  },
  "wptckylm.org": {
    source: "wptc_kayamkulam",
    allowedPath: (p) =>
      p === "/prevQuestions.php" || p === "/PrintQues.php" || p === "/frmprevQuestions.php" || p.startsWith("/QP/"),
  },
  "www.wptckylm.org": {
    source: "wptc_kayamkulam",
    allowedPath: (p) =>
      p === "/prevQuestions.php" || p === "/PrintQues.php" || p === "/frmprevQuestions.php" || p.startsWith("/QP/"),
  },
  "raw.githubusercontent.com": {
    source: "polypmna_notes",
    // PDFs must be pinned to an immutable 40-char commit SHA under notes/2021/.
    allowedPath: (p) => {
      const match = p.match(/^\/nandurpm\/poly-pmna-pdf-files\/([^/]+)\/notes\/2021\/[A-Za-z0-9._-]+\/v\d+\/[A-Za-z0-9._-]+\.pdf$/);
      return Boolean(match && COMMIT_SHA_PATTERN.test(match[1]));
    },
  },
  "api.github.com": {
    source: "polypmna_notes",
    allowedPath: (p) =>
      p.startsWith(`/repos/${POLY_PMNA_REPO}/contents/`) || p === `/repos/${POLY_PMNA_REPO}/commits`,
    allowedQuery: (p, search) =>
      p === `/repos/${POLY_PMNA_REPO}/commits` ? search === POLY_PMNA_COMMITS_QUERY : true,
  },
};

export const ALLOWED_INGESTION_HOSTS = new Set(Object.keys(HOST_RULES));

/**
 * Resolves `rawUrl` against `baseUrl` and returns a canonical HTTPS URL only
 * when its host AND path belong to a verified educational source. Blocks SSRF,
 * credential-in-URL tricks, non-standard ports and off-domain redirects.
 */
export function toSafeIngestionUrl(
  rawUrl: string | null | undefined,
  baseUrl?: string,
  expectedSource?: IngestionSourceId,
): string | null {
  const raw = rawUrl?.trim();
  if (!raw || raw.startsWith("#") || /^(?:javascript|data|vbscript|file|ftp):/i.test(raw)) return null;
  try {
    const url = new URL(raw, baseUrl);
    const host = url.hostname.toLowerCase();
    const rule = HOST_RULES[host];
    if (!rule) return null;
    if (expectedSource && rule.source !== expectedSource) return null;
    if (url.protocol === "http:") url.protocol = "https:";
    if (url.protocol !== "https:") return null;
    if (url.username || url.password) return null;
    if (url.port && url.port !== "443") return null;
    // Normalise path traversal before testing the allowlisted prefix.
    const normalizedPath = new URL(url.toString()).pathname;
    const lowerPath = normalizedPath.toLowerCase();
    if (
      normalizedPath.includes("..") ||
      lowerPath.includes("%2e") ||
      lowerPath.includes("%2f") ||
      lowerPath.includes("%5c") ||
      normalizedPath.includes("\\") ||
      !rule.allowedPath(normalizedPath) ||
      (rule.allowedQuery ? !rule.allowedQuery(normalizedPath, url.search) : false)
    ) {
      return null;
    }
    url.hash = "";
    return url.toString();
  } catch {
    return null;
  }
}

export function ingestionSourceForUrl(rawUrl: string): IngestionSourceId | null {
  try {
    const host = new URL(rawUrl).hostname.toLowerCase();
    return HOST_RULES[host]?.source ?? null;
  } catch {
    return null;
  }
}

export function crawlDelayForHost(rawUrl: string): number {
  const source = ingestionSourceForUrl(rawUrl);
  return source ? INGESTION_SOURCES[source].crawlDelayMs : 2_000;
}
