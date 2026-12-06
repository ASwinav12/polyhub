import * as cheerio from "cheerio";
import { canonicalMonth, extractExamSessionFromText } from "@/lib/analysis/classify";
import {
  COMMIT_SHA_PATTERN,
  INGESTION_SOURCES,
  MAX_INGESTION_PDF_BYTES,
  POLY_PMNA_REPO,
  toSafeIngestionUrl,
  type IngestionSourceId,
} from "@/lib/ingestion/config";
import type { IngestionCandidate } from "@/lib/ingestion/shared";

export class IngestionSourceError extends Error {
  readonly code: "layout_changed" | "invalid_manifest";

  constructor(code: "layout_changed" | "invalid_manifest", message: string) {
    super(message);
    this.name = "IngestionSourceError";
    this.code = code;
  }
}

export type ParsedSourceIndex = {
  source: IngestionSourceId;
  candidates: IngestionCandidate[];
  /** Sub-pages that must be fetched before candidates are complete (WPTC). */
  subpageUrls: string[];
  skippedOffDomain: number;
  skippedWrongRevision: number;
};

const NSS_FOLDER_BRANCH: Record<string, string | null> = {
  general: null,
  civil: "CE",
  mechanical: "ME",
  electrical: "EE",
  computer: "CT",
  electronics: "EC",
};

function fileNameFromUrl(url: string): string {
  const segment = new URL(url).pathname.split("/").pop() ?? "document.pdf";
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

function extractLeadingCode(value: string): string | null {
  const ted = value.match(/TED\s*\(\s*21\s*\)\s*[-–_]?\s*(\d{4}[A-Z]?)/i);
  if (ted) return ted[1].toUpperCase();
  const leading = value.match(/(?:^|[\s/_(-])(\d{4}[A-Z]?)(?=[\s_.()\-]|$)/);
  return leading ? leading[1].toUpperCase() : null;
}

/**
 * Parses NSS Polytechnic Pandalam's /questions.php. Direct static PDFs only;
 * every link must live under /pdf/questions/<department>/ on the same host.
 */
export function parseNssQuestions(html: string, indexUrl = INGESTION_SOURCES.nss_pandalam.indexUrl): ParsedSourceIndex {
  const $ = cheerio.load(html);
  const candidates: IngestionCandidate[] = [];
  const seen = new Set<string>();
  let skippedOffDomain = 0;

  $("a[href]").each((_, el) => {
    const href = $(el).attr("href");
    if (!href || !/\.pdf(?:[?#]|$)/i.test(href)) return;
    const safe = toSafeIngestionUrl(href, indexUrl, "nss_pandalam");
    if (!safe) {
      skippedOffDomain += 1;
      return;
    }
    if (seen.has(safe)) return;
    seen.add(safe);

    const folder = new URL(safe).pathname.match(/^\/pdf\/questions\/([^/]+)\//)?.[1]?.toLowerCase() ?? "";
    const fileName = fileNameFromUrl(safe);
    const label = $(el).text().trim() || fileName;
    const session = extractExamSessionFromText(fileName, label);
    const lower = `${fileName} ${label}`.toLowerCase();
    const examType = lower.includes("model") ? "model" : /ted\(21\)\d{4}[a-z]?_qp/i.test(fileName) ? "regular" : null;

    candidates.push({
      source: "nss_pandalam",
      sourceUrl: safe,
      indexUrl,
      fileName,
      sourceLabel: label,
      hint: {
        branchCode: NSS_FOLDER_BRANCH[folder] ?? null,
        subjectCode: extractLeadingCode(fileName) ?? extractLeadingCode(label),
        materialType: "question_paper",
        examType,
        sessionMonth: session?.month ?? null,
        sessionYear: session?.year ?? null,
      },
    });
  });

  if (candidates.length < INGESTION_SOURCES.nss_pandalam.minExpectedCandidates) {
    throw new IngestionSourceError(
      "layout_changed",
      `NSS questions page yielded ${candidates.length} PDFs (expected at least ${INGESTION_SOURCES.nss_pandalam.minExpectedCandidates}); aborting discovery rather than treating a redesigned/blocked page as empty.`,
    );
  }

  return { source: "nss_pandalam", candidates, subpageUrls: [], skippedOffDomain, skippedWrongRevision: 0 };
}

/**
 * Parses WPTC Kayamkulam's prevQuestions.php index. Only Scheme 2021 listings
 * and mixed 2021/2015 listings (filtered per-row later) are followed. The
 * "All Examinations" aggregate link is skipped when individual sittings exist
 * so we respect the site's 10-second Crawl-delay.
 */
export function parseWptcIndex(html: string, indexUrl = INGESTION_SOURCES.wptc_kayamkulam.indexUrl): ParsedSourceIndex {
  const $ = cheerio.load(html);
  const subpages = new Map<string, boolean>();
  let skippedWrongRevision = 0;

  $("a[href]").each((_, el) => {
    const href = $(el).attr("href") ?? "";
    const safe = toSafeIngestionUrl(href, indexUrl, "wptc_kayamkulam");
    if (!safe) return;
    const url = new URL(safe);
    if (url.pathname === "/PrintQues.php") {
      const ex = url.searchParams.get("ex") ?? "";
      if (/^(?:Apr|Nov)20(?:2[3-9]|[3-9]\d)$/i.test(ex)) subpages.set(safe, false);
      return;
    }
    if (url.pathname === "/frmprevQuestions.php") {
      const exam = url.searchParams.get("selExam") ?? "";
      if (/Rev\.?2021/i.test(exam)) {
        subpages.set(safe, /^All-/i.test(exam));
      } else if (/Rev\.?(?:2015|2010)/i.test(exam)) {
        skippedWrongRevision += 1;
      }
    }
  });

  const subpageUrls = [...subpages.entries()]
    .filter(([, isAggregate]) => !isAggregate)
    .map(([url]) => url);

  if (subpageUrls.length < INGESTION_SOURCES.wptc_kayamkulam.minExpectedCandidates) {
    throw new IngestionSourceError(
      "layout_changed",
      `WPTC index yielded ${subpageUrls.length} Scheme 2021 sub-pages; expected at least ${INGESTION_SOURCES.wptc_kayamkulam.minExpectedCandidates}.`,
    );
  }

  return {
    source: "wptc_kayamkulam",
    candidates: [],
    subpageUrls,
    skippedOffDomain: 0,
    skippedWrongRevision,
  };
}

/**
 * Parses a WPTC PrintQues.php / frmprevQuestions.php listing. Google Drive and
 * other external hosts are counted and skipped (never fetched); TED(15) rows
 * are skipped before any download.
 */
export function parseWptcSubpage(html: string, pageUrl: string): ParsedSourceIndex {
  const safePage = toSafeIngestionUrl(pageUrl, undefined, "wptc_kayamkulam");
  if (!safePage) throw new IngestionSourceError("layout_changed", "Unsafe WPTC sub-page URL.");

  const $ = cheerio.load(html);
  const url = new URL(safePage);
  const exParam = url.searchParams.get("ex") ?? url.searchParams.get("selExam") ?? "";
  const pageSession = (() => {
    const m = exParam.match(/(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*[-\s]*((?:19|20)\d{2})/i);
    return m ? { month: canonicalMonth(m[1]), year: Number(m[2]) } : null;
  })();

  const candidates: IngestionCandidate[] = [];
  const seen = new Set<string>();
  let skippedOffDomain = 0;
  let skippedWrongRevision = 0;

  $("tr").each((_, row) => {
    const cells = $(row)
      .find("td, th")
      .map((__, cell) => $(cell).text().replace(/\s+/g, " ").trim())
      .get();
    const rowText = cells.join(" | ");
    if (/TED\s*\(\s*15\s*\)|\b2015\b/.test(rowText) && !/TED\s*\(\s*21\s*\)/i.test(rowText)) {
      if ($(row).find("a[href]").length > 0) skippedWrongRevision += 1;
      return;
    }

    $(row)
      .find("a[href]")
      .each((__, anchor) => {
        const href = $(anchor).attr("href") ?? "";
        if (/drive\.google\.com|docs\.google\.com/i.test(href)) {
          skippedOffDomain += 1;
          return;
        }
        if (!/\.pdf(?:[?#]|$)/i.test(href)) return;
        const safe = toSafeIngestionUrl(href, safePage, "wptc_kayamkulam");
        if (!safe) {
          skippedOffDomain += 1;
          return;
        }
        if (seen.has(safe)) return;
        seen.add(safe);

        const fileName = fileNameFromUrl(safe);
        const subjectNameCell =
          cells.find((cell) => /\([A-Za-z]{3}\d{4}\)/.test(cell) && !/^TED/i.test(cell)) ??
          $(anchor).text().trim();
        const isModel = /model/i.test(`${fileName} ${rowText}`);
        const session = pageSession?.month
          ? { month: pageSession.month, year: pageSession.year! }
          : extractExamSessionFromText(rowText, fileName);

        candidates.push({
          source: "wptc_kayamkulam",
          sourceUrl: safe,
          indexUrl: safePage,
          fileName,
          sourceLabel: subjectNameCell || fileName,
          hint: {
            branchCode: null,
            subjectCode: extractLeadingCode(fileName) ?? extractLeadingCode(cells[1] ?? ""),
            materialType: "question_paper",
            examType: isModel ? "model" : session ? "regular" : null,
            sessionMonth: session?.month ?? null,
            sessionYear: session?.year ?? null,
          },
        });
      });
  });

  return { source: "wptc_kayamkulam", candidates, subpageUrls: [], skippedOffDomain, skippedWrongRevision };
}

type PolyPmnaManifest = {
  revision?: string;
  sourceCommit?: string;
  subjects?: {
    code?: string;
    title?: string;
    revision?: string;
    status?: string;
    pdfUrl?: string;
    bytes?: number;
    sha256?: string;
  }[];
};

/**
 * Extracts the immutable 40-char commit in `nandurpm/poly-pmna-pdf-files` that
 * last published `manifests/notes-2021.json` from the GitHub Commits API.
 */
export function resolvePolyPmnaManifestCommit(raw: unknown): string {
  const first = Array.isArray(raw) ? (raw[0] as { sha?: unknown } | undefined) : undefined;
  const sha = typeof first?.sha === "string" ? first.sha.trim().toLowerCase() : "";
  if (!COMMIT_SHA_PATTERN.test(sha)) {
    throw new IngestionSourceError(
      "invalid_manifest",
      "Could not resolve the poly-pmna-pdf-files commit that published notes-2021.json.",
    );
  }
  return sha;
}

/**
 * Parses POLY PMNA's notes-2021.json manifest and rewrites every PDF URL to
 * `pdfRepoCommit` — the immutable poly-pmna-pdf-files commit that published the
 * manifest (NOT `manifest.sourceCommit`, which is the website repo's SHA and
 * returns 404 on the PDF repo). Only catalogued course codes within the 10 MiB
 * budget are returned; each download is still verified against `entry.sha256`.
 */
export function parsePolyPmnaManifest(
  raw: unknown,
  catalogCodes: ReadonlySet<string>,
  indexUrl = INGESTION_SOURCES.polypmna_notes.indexUrl,
  pdfRepoCommit?: string,
): ParsedSourceIndex {
  const manifest = raw as PolyPmnaManifest;
  if (
    !pdfRepoCommit ||
    !COMMIT_SHA_PATTERN.test(pdfRepoCommit) ||
    !manifest ||
    String(manifest.revision) !== "2021" ||
    !manifest.sourceCommit ||
    !COMMIT_SHA_PATTERN.test(manifest.sourceCommit) ||
    !Array.isArray(manifest.subjects)
  ) {
    throw new IngestionSourceError("invalid_manifest", "POLY PMNA notes-2021 manifest schema or commit pin is invalid.");
  }

  const candidates: IngestionCandidate[] = [];
  let skippedWrongRevision = 0;
  let skippedOffDomain = 0;

  for (const entry of manifest.subjects) {
    if (entry.status !== "published") continue;
    if (String(entry.revision) !== "2021") {
      skippedWrongRevision += 1;
      continue;
    }
    const code = (entry.code ?? "").trim().toUpperCase();
    if (!code || !catalogCodes.has(code)) continue;
    if (!entry.bytes || entry.bytes <= 0 || entry.bytes > MAX_INGESTION_PDF_BYTES) {
      skippedOffDomain += 1;
      continue;
    }
    if (!entry.sha256 || !/^[a-f0-9]{64}$/.test(entry.sha256)) {
      skippedOffDomain += 1;
      continue;
    }
    const original = entry.pdfUrl ?? "";
    const prefix = `https://raw.githubusercontent.com/${POLY_PMNA_REPO}/main/`;
    if (!original.startsWith(prefix)) {
      skippedOffDomain += 1;
      continue;
    }
    const pinned = `https://raw.githubusercontent.com/${POLY_PMNA_REPO}/${pdfRepoCommit}/${original.slice(prefix.length)}`;
    const safe = toSafeIngestionUrl(pinned, undefined, "polypmna_notes");
    if (!safe) {
      skippedOffDomain += 1;
      continue;
    }

    candidates.push({
      source: "polypmna_notes",
      sourceUrl: safe,
      indexUrl,
      fileName: `${code}-rev2021-notes.pdf`,
      sourceLabel: entry.title?.trim() || `${code} Revision 2021 notes`,
      hint: {
        branchCode: null,
        subjectCode: code,
        materialType: "study_notes",
        examType: null,
      },
      expectedSha256: entry.sha256,
      expectedBytes: entry.bytes,
    });
  }

  if (candidates.length < INGESTION_SOURCES.polypmna_notes.minExpectedCandidates) {
    throw new IngestionSourceError(
      "layout_changed",
      `POLY PMNA manifest matched ${candidates.length} catalogued Rev 2021 notes (expected at least ${INGESTION_SOURCES.polypmna_notes.minExpectedCandidates}).`,
    );
  }

  return { source: "polypmna_notes", candidates, subpageUrls: [], skippedOffDomain, skippedWrongRevision };
}
