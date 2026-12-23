import { MAX_FILE_SIZE_BYTES } from "@/lib/constants";
import { NOTES_REVISIONS, MIRRORED_DIPLOMA_REVISIONS, type RevisionScheme } from "@/lib/revisions";

export type IngestionSourceId = "nss_pandalam" | "wptc_kayamkulam" | "polypmna_notes" | "sitttr_official";

export type IngestionSourceConfig = {
  id: IngestionSourceId;
  label: string;
  institution: string;
  indexUrl: string;
  kind: "question_papers" | "study_notes" | "official_curriculum";
  /** robots.txt Crawl-delay where declared, otherwise a polite conservative delay. */
  crawlDelayMs: number;
  minExpectedCandidates: number;
  revisions: readonly RevisionScheme[];
};

export const INGESTION_SOURCES: Record<IngestionSourceId, IngestionSourceConfig> = {
  sitttr_official: {
    id: "sitttr_official",
    label: "SITTTR Kerala (Official SBTE Curriculum) — Rev 2015 / 2021 / 2026",
    institution: "SITTTR Kalamassery (DTE / SBTE Kerala)",
    indexUrl: "https://api.github.com/repos/nandurpm/poly-pmna-pdf-files/contents/manifests/sitttr-2021.json?ref=main",
    kind: "official_curriculum",
    crawlDelayMs: 800,
    minExpectedCandidates: 30,
    revisions: MIRRORED_DIPLOMA_REVISIONS,
  },
  nss_pandalam: {
    id: "nss_pandalam",
    label: "NSS Polytechnic Pandalam — Papers",
    institution: "NSS Polytechnic, Pandalam",
    indexUrl: "https://nsspolytechnic.ac.in/questions.php",
    kind: "question_papers",
    crawlDelayMs: 1_500,
    minExpectedCandidates: 80,
    revisions: ["2021"],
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
    revisions: ["2021"],
  },
  polypmna_notes: {
    id: "polypmna_notes",
    label: "POLY PMNA (GPTC Perinthalmanna) — Rev 2021 & 2026 Notes",
    institution: "POLY PMNA Study Hub",
    indexUrl: "https://api.github.com/repos/nandurpm/poly-pmna-pdf-files/contents/manifests/notes-2021.json?ref=main",
    kind: "study_notes",
    crawlDelayMs: 800,
    minExpectedCandidates: 40,
    revisions: NOTES_REVISIONS,
  },
};

export const INGESTION_SOURCE_IDS = Object.keys(INGESTION_SOURCES) as IngestionSourceId[];

export function isIngestionSourceId(value: string | null | undefined): value is IngestionSourceId {
  return Boolean(value && value in INGESTION_SOURCES);
}

export const POLY_PMNA_REPO = "nandurpm/poly-pmna-pdf-files";
export const POLY_PMNA_MANIFEST_PATH = "manifests/notes-2021.json";

export function polyPmnaNotesManifestPath(revision: RevisionScheme): string {
  if (!(NOTES_REVISIONS as readonly string[]).includes(revision)) {
    throw new Error(`No verified POLY PMNA notes manifest for revision ${revision}.`);
  }
  return `manifests/notes-${revision}.json`;
}

export function polyPmnaSitttrManifestPath(revision: RevisionScheme): string {
  if (!(MIRRORED_DIPLOMA_REVISIONS as readonly string[]).includes(revision)) {
    throw new Error(`No verified SITTTR mirror manifest for revision ${revision}.`);
  }
  return `manifests/sitttr-${revision}.json`;
}

export const POLY_PMNA_ALLOWED_MANIFEST_PATHS = new Set<string>([
  ...NOTES_REVISIONS.map((r) => `manifests/notes-${r}.json`),
  ...MIRRORED_DIPLOMA_REVISIONS.map((r) => `manifests/sitttr-${r}.json`),
]);

export function polyPmnaContentsUrl(manifestPath: string): string {
  if (!POLY_PMNA_ALLOWED_MANIFEST_PATHS.has(manifestPath)) {
    throw new Error(`Manifest path is not allowlisted: ${manifestPath}`);
  }
  return `https://api.github.com/repos/${POLY_PMNA_REPO}/contents/${manifestPath}?ref=main`;
}

export function polyPmnaCommitsQuery(manifestPath: string): string {
  if (!POLY_PMNA_ALLOWED_MANIFEST_PATHS.has(manifestPath)) {
    throw new Error(`Manifest path is not allowlisted: ${manifestPath}`);
  }
  return `?path=${manifestPath}&sha=main&per_page=1`;
}

export function polyPmnaCommitsUrl(manifestPath: string): string {
  return `https://api.github.com/repos/${POLY_PMNA_REPO}/commits${polyPmnaCommitsQuery(manifestPath)}`;
}

/**
 * `manifest.sourceCommit` belongs to the upstream website repo, NOT the PDF repo.
 * We resolve the immutable PDF-repo commit that last published the manifest so
 * PDF URLs are pinned to a commit that actually contains them.
 */
export const POLY_PMNA_COMMITS_QUERY = polyPmnaCommitsQuery(POLY_PMNA_MANIFEST_PATH);
export const POLY_PMNA_COMMITS_URL = `https://api.github.com/repos/${POLY_PMNA_REPO}/commits${POLY_PMNA_COMMITS_QUERY}`;
export const COMMIT_SHA_PATTERN = /^[a-f0-9]{40}$/;

/**
 * Immutable commit that last published each upstream manifest, verified during
 * the 817-PDF full-byte zero-write audit (2026-12-06). Used only if the
 * unauthenticated GitHub Commits API is rate-limited (HTTP 403/429 from shared
 * serverless egress IPs); manifests are then read from raw.githubusercontent.com
 * at this exact commit, and every PDF is still SHA-256 verified.
 */
export const VERIFIED_MANIFEST_FALLBACK_COMMITS: Readonly<Record<string, string>> = {
  "manifests/sitttr-2015.json": "230ee9d3656f4705a3ac62ce7b13f3ac5ce2847e",
  "manifests/sitttr-2021.json": "230ee9d3656f4705a3ac62ce7b13f3ac5ce2847e",
  "manifests/sitttr-2026.json": "230ee9d3656f4705a3ac62ce7b13f3ac5ce2847e",
  "manifests/notes-2021.json": "df3ab97e170997b2e4295f9e5f0b1c01f73b5945",
  "manifests/notes-2026.json": "4c664e1f004356304f9e219bf4e1a3c5888276ab",
};

export function polyPmnaRawManifestUrl(manifestPath: string, commitSha: string): string {
  if (!POLY_PMNA_ALLOWED_MANIFEST_PATHS.has(manifestPath) || !COMMIT_SHA_PATTERN.test(commitSha)) {
    throw new Error(`Invalid pinned manifest URL inputs: ${manifestPath}`);
  }
  return `https://raw.githubusercontent.com/${POLY_PMNA_REPO}/${commitSha.toLowerCase()}/${manifestPath}`;
}

export const INGESTION_FETCH_TIMEOUT_MS = 20_000;
export const INGESTION_RETRY_DELAY_MS = 1_500;
export const MAX_INGESTION_HTML_BYTES = 2 * 1024 * 1024;
/** sitttr-2021.json is ~4.5 MB; 8 MiB leaves headroom without allowing unbounded JSON. */
export const MAX_INGESTION_MANIFEST_BYTES = 8 * 1024 * 1024;
export const MAX_INGESTION_PDF_BYTES = MAX_FILE_SIZE_BYTES; // 10 MiB, same as student uploads
export const MAX_REDIRECT_HOPS = 3;
export const DEFAULT_BATCH_LIMIT = 4;
export const MAX_BATCH_LIMIT = 8;
/**
 * Per-source batch caps. WPTC Kayamkulam declares `Crawl-delay: 10` in
 * robots.txt, so every request (index, sub-page, PDF) costs ~10s of host
 * pacing plus its own fetch time. An 8-PDF batch therefore needs ~80s+ of
 * pacing alone and can never finish inside the 60s serverless route limit
 * (the request dies with HTTP 504 before any commit lands). Cap WPTC at 2
 * PDFs per request; the exhaustive loop resumes until the queue is empty.
 */
export const INGESTION_SOURCE_BATCH_LIMITS: Partial<Record<IngestionSourceId, number>> = {
  wptc_kayamkulam: 2,
};

export function batchLimitForSource(
  source: IngestionSourceId | null | undefined,
  requested: number,
): number {
  const capped = Math.min(MAX_BATCH_LIMIT, Math.max(1, Math.floor(requested)));
  if (!source) return capped;
  return Math.min(capped, INGESTION_SOURCE_BATCH_LIMITS[source] ?? capped);
}
export const MAX_CANDIDATES_PER_PLAN = 2_400;
/** Register discovered candidates in bounded chunks so SQL JSON parsing stays fast. */
export const INGESTION_PLAN_CHUNK_SIZE = 400;
/** Stop starting new PDF downloads after this elapsed budget so maxDuration=60 routes finish cleanly. */
export const INGESTION_TIME_BUDGET_MS = 46_000;

export function defaultIngestionUserAgent() {
  const site = process.env.NEXT_PUBLIC_SITE_URL?.trim() || "https://github.com/ASwinav12/polyhub";
  return `PolyHub-ResourceIngestion/1.1 (+${site})`;
}

const PINNED_NOTES_PATH =
  /^\/nandurpm\/poly-pmna-pdf-files\/([a-f0-9]{40})\/notes\/(2015|2019|2021|2026)\/[A-Za-z0-9._-]+\/v\d+\/[A-Za-z0-9._-]+\.pdf$/;
const PINNED_MANIFEST_PATH =
  /^\/nandurpm\/poly-pmna-pdf-files\/([a-f0-9]{40})\/manifests\/(?:sitttr|notes)-(?:2015|2021|2026)\.json$/;
const PINNED_SITTTR_PATH =
  /^\/nandurpm\/poly-pmna-pdf-files\/([a-f0-9]{40})\/sitttr\/revision-(2015|2019|2021|2026)\/(syllabus|model-question-papers?|lab-manual)\/(?:[A-Za-z0-9._-]+\/){1,3}[A-Za-z0-9._-]+\.pdf$/;

type HostRule = {
  sources: readonly IngestionSourceId[];
  allowedPath: (pathname: string) => boolean;
  allowedQuery?: (pathname: string, search: string) => boolean;
};

function isAllowedCommitsQuery(search: string): boolean {
  for (const manifestPath of POLY_PMNA_ALLOWED_MANIFEST_PATHS) {
    if (search === `?path=${manifestPath}&sha=main&per_page=1`) return true;
  }
  return false;
}

const HOST_RULES: Record<string, HostRule> = {
  "nsspolytechnic.ac.in": {
    sources: ["nss_pandalam"],
    allowedPath: (p) => p === "/questions.php" || p.startsWith("/pdf/questions/"),
  },
  "www.nsspolytechnic.ac.in": {
    sources: ["nss_pandalam"],
    allowedPath: (p) => p === "/questions.php" || p.startsWith("/pdf/questions/"),
  },
  "wptckylm.org": {
    sources: ["wptc_kayamkulam"],
    allowedPath: (p) =>
      p === "/prevQuestions.php" || p === "/PrintQues.php" || p === "/frmprevQuestions.php" || p.startsWith("/QP/"),
  },
  "www.wptckylm.org": {
    sources: ["wptc_kayamkulam"],
    allowedPath: (p) =>
      p === "/prevQuestions.php" || p === "/PrintQues.php" || p === "/frmprevQuestions.php" || p.startsWith("/QP/"),
  },
  "raw.githubusercontent.com": {
    sources: ["polypmna_notes", "sitttr_official"],
    // PDFs must be pinned to an immutable 40-char commit SHA under notes/<rev>/ or sitttr/revision-<rev>/.
    allowedPath: (p) => PINNED_NOTES_PATH.test(p) || PINNED_SITTTR_PATH.test(p) || PINNED_MANIFEST_PATH.test(p),
  },
  "api.github.com": {
    sources: ["polypmna_notes", "sitttr_official"],
    allowedPath: (p) => {
      if (p === `/repos/${POLY_PMNA_REPO}/commits`) return true;
      const prefix = `/repos/${POLY_PMNA_REPO}/contents/`;
      if (!p.startsWith(prefix)) return false;
      const rel = p.slice(prefix.length);
      if (rel.startsWith("manifests/")) return POLY_PMNA_ALLOWED_MANIFEST_PATHS.has(rel);
      return rel.startsWith("notes/") || rel.startsWith("sitttr/revision-");
    },
    allowedQuery: (p, search) => {
      if (p === `/repos/${POLY_PMNA_REPO}/commits`) return isAllowedCommitsQuery(search);
      return search === "" || search === "?ref=main" || /^\?ref=[a-f0-9]{40}$/.test(search);
    },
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
    if (expectedSource && !rule.sources.includes(expectedSource)) return null;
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
    if (expectedSource === "polypmna_notes") {
      if (
        host === "raw.githubusercontent.com" &&
        !PINNED_NOTES_PATH.test(normalizedPath) &&
        !/^\/nandurpm\/poly-pmna-pdf-files\/[a-f0-9]{40}\/manifests\/notes-(?:2021|2026)\.json$/.test(normalizedPath)
      ) {
        return null;
      }
      if (
        host === "api.github.com" &&
        normalizedPath.startsWith(`/repos/${POLY_PMNA_REPO}/contents/`) &&
        !normalizedPath.endsWith("/notes-2021.json") &&
        !normalizedPath.endsWith("/notes-2026.json") &&
        !normalizedPath.includes("/contents/notes/")
      ) {
        return null;
      }
    }
    if (expectedSource === "sitttr_official") {
      if (
        host === "raw.githubusercontent.com" &&
        !PINNED_SITTTR_PATH.test(normalizedPath) &&
        !/^\/nandurpm\/poly-pmna-pdf-files\/[a-f0-9]{40}\/manifests\/sitttr-(?:2015|2021|2026)\.json$/.test(normalizedPath)
      ) {
        return null;
      }
      if (
        host === "api.github.com" &&
        normalizedPath.startsWith(`/repos/${POLY_PMNA_REPO}/contents/`) &&
        !/manifests\/sitttr-(?:2015|2021|2026)\.json$/.test(normalizedPath) &&
        !normalizedPath.includes("/contents/sitttr/revision-")
      ) {
        return null;
      }
    }
    return url.toString();
  } catch {
    return null;
  }
}

const SITTTR_ALLOWED_ROUTES = new Set([
  "site/diploma-syllabus-show",
  "site/diploma-model-question-paper-show",
  "site/diploma-syllabus-course-contents",
  "site/diploma-syllabus-courses",
  "site/diploma-syllabus",
  "site/diploma-modelqp",
  "site/download-file",
]);

/**
 * Validates an official SITTTR origin URL recorded as provenance for a mirrored
 * PDF. These URLs are displayed to users/admins for audit; PDF bytes are
 * downloaded only from the immutable commit-pinned mirror above.
 */
export function toSafeSitttrOfficialUrl(rawUrl: string | null | undefined): string | null {
  const raw = rawUrl?.trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    const host = url.hostname.toLowerCase();
    if (host !== "sitttrkerala.ac.in" && host !== "www.sitttrkerala.ac.in") return null;
    if (url.protocol === "http:") url.protocol = "https:";
    if (url.protocol !== "https:" || url.username || url.password || (url.port && url.port !== "443")) return null;
    if (url.pathname.includes("..") || /%2e|%2f|%5c/i.test(url.pathname)) return null;
    if (url.pathname === "/index.php") {
      const route = (url.searchParams.get("r") ?? "").replace(/%2F/gi, "/");
      if (!SITTTR_ALLOWED_ROUTES.has(route)) return null;
    } else if (!/^\/syllabus\/(?:rev(?:2015|2019|2021|2026)|kgce-2022)\/[A-Za-z0-9._-]+\.pdf$/i.test(url.pathname)) {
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
    const url = new URL(rawUrl);
    const host = url.hostname.toLowerCase();
    if (host === "raw.githubusercontent.com" && PINNED_SITTTR_PATH.test(url.pathname)) return "sitttr_official";
    if (host === "raw.githubusercontent.com" && PINNED_NOTES_PATH.test(url.pathname)) return "polypmna_notes";
    return HOST_RULES[host]?.sources[0] ?? null;
  } catch {
    return null;
  }
}

export function crawlDelayForHost(rawUrl: string): number {
  const source = ingestionSourceForUrl(rawUrl);
  return source ? INGESTION_SOURCES[source].crawlDelayMs : 2_000;
}
