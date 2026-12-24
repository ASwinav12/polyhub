import * as cheerio from "cheerio";
import { canonicalMonth, extractExamSessionFromText } from "@/lib/analysis/classify";
import type { CatalogLite } from "@/lib/analysis/classify";
import {
  COMMIT_SHA_PATTERN,
  INGESTION_SOURCES,
  MAX_INGESTION_PDF_BYTES,
  POLY_PMNA_REPO,
  toSafeIngestionUrl,
  toSafeSitttrOfficialUrl,
  type IngestionSourceId,
} from "@/lib/ingestion/config";
import { DEFAULT_REVISION, type MirroredDiplomaRevision, type RevisionScheme } from "@/lib/revisions";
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
  /** Entries skipped because no official SITTTR syllabus exists for that revision/code. */
  skippedNoOfficialSyllabus?: number;
  /** Programme-wide official documents (rules, handbooks, activity points) tied to the scheme itself. */
  schemeDocuments?: SitttrSchemeDocument[];
};

export type SitttrSchemeDocument = {
  revision: RevisionScheme;
  slug: string;
  sourceUrl: string;
  officialSourceUrl: string | null;
  sha256: string;
  bytes: number;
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
      revision: DEFAULT_REVISION,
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
          revision: DEFAULT_REVISION,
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
      "Could not resolve the poly-pmna-pdf-files commit that published the manifest.",
    );
  }
  return sha;
}

/**
 * Parses POLY PMNA's notes-<revision>.json manifest (2021 or 2026) and rewrites
 * every PDF URL to `pdfRepoCommit` — the immutable poly-pmna-pdf-files commit
 * that published the manifest (NOT `manifest.sourceCommit`, which is the
 * website repo's SHA and returns 404 on the PDF repo).
 *
 * `catalogCodes` MUST be the set of subject codes verified for THIS revision.
 * For 2026, upstream publishes speculative Sem 3–6 placeholder handbooks before
 * SITTTR has released those syllabi; passing only official SITTTR Rev 2026
 * syllabus codes rejects them at discovery time.
 */
export function parsePolyPmnaNotesManifest(
  raw: unknown,
  revision: RevisionScheme,
  catalogCodes: ReadonlySet<string>,
  indexUrl: string,
  pdfRepoCommit?: string,
): ParsedSourceIndex {
  const manifest = raw as PolyPmnaManifest;
  if (
    !pdfRepoCommit ||
    !COMMIT_SHA_PATTERN.test(pdfRepoCommit) ||
    !manifest ||
    String(manifest.revision) !== revision ||
    !manifest.sourceCommit ||
    !COMMIT_SHA_PATTERN.test(manifest.sourceCommit) ||
    !Array.isArray(manifest.subjects)
  ) {
    throw new IngestionSourceError(
      "invalid_manifest",
      `POLY PMNA notes-${revision} manifest schema or commit pin is invalid.`,
    );
  }

  const candidates: IngestionCandidate[] = [];
  const seenCodes = new Set<string>();
  let skippedWrongRevision = 0;
  let skippedOffDomain = 0;
  let skippedNoOfficialSyllabus = 0;

  for (const entry of manifest.subjects) {
    if (entry.status !== "published") continue;
    if (String(entry.revision) !== revision) {
      skippedWrongRevision += 1;
      continue;
    }
    const code = (entry.code ?? "").trim().toUpperCase();
    if (!code || !catalogCodes.has(code)) {
      skippedNoOfficialSyllabus += 1;
      continue;
    }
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
    const relPath = original.slice(prefix.length);
    // Path must stay inside this revision's notes folder — never follow a
    // notes-2021 manifest entry into notes/2026/ or vice versa.
    if (!relPath.startsWith(`notes/${revision}/${code}/`)) {
      skippedWrongRevision += 1;
      continue;
    }
    const pinned = `https://raw.githubusercontent.com/${POLY_PMNA_REPO}/${pdfRepoCommit}/${relPath}`;
    const safe = toSafeIngestionUrl(pinned, undefined, "polypmna_notes");
    if (!safe) {
      skippedOffDomain += 1;
      continue;
    }
    if (seenCodes.has(code)) continue;
    seenCodes.add(code);

    candidates.push({
      source: "polypmna_notes",
      revision,
      sourceUrl: safe,
      indexUrl,
      fileName: `${code}-rev${revision}-notes.pdf`,
      sourceLabel: entry.title?.trim() || `${code} Revision ${revision} notes`,
      hint: {
        revision,
        branchCode: null,
        subjectCode: code,
        materialType: "study_notes",
        examType: null,
      },
      expectedSha256: entry.sha256,
      expectedBytes: entry.bytes,
    });
  }

  const minExpected = revision === "2021" ? INGESTION_SOURCES.polypmna_notes.minExpectedCandidates : 20;
  if (candidates.length < minExpected) {
    throw new IngestionSourceError(
      "layout_changed",
      `POLY PMNA manifest matched ${candidates.length} catalogued Rev ${revision} notes (expected at least ${minExpected}).`,
    );
  }

  return {
    source: "polypmna_notes",
    candidates,
    subpageUrls: [],
    skippedOffDomain,
    skippedWrongRevision,
    skippedNoOfficialSyllabus,
  };
}

/** Backward-compatible Rev 2021 entry point. */
export function parsePolyPmnaManifest(
  raw: unknown,
  catalogCodes: ReadonlySet<string>,
  indexUrl = INGESTION_SOURCES.polypmna_notes.indexUrl,
  pdfRepoCommit?: string,
): ParsedSourceIndex {
  return parsePolyPmnaNotesManifest(raw, DEFAULT_REVISION, catalogCodes, indexUrl, pdfRepoCommit);
}

type SitttrManifestDocument = {
  revision?: string;
  documentType?: string;
  department?: string;
  semester?: string;
  courseCode?: string;
  courseName?: string;
  path?: string;
  canonicalPath?: string;
  pdfUrl?: string;
  sourceUrl?: string;
  bytes?: number;
  pages?: number;
  sha256?: string;
  status?: string;
};

function normalizeDepartment(value: string): string {
  return value
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const DEPARTMENT_ALIASES: Record<string, string> = {
  "electrical electronics engineering": "electrical and electronics engineering",
  "computer science engineering": "computer science and engineering",
  "civil environmental engineering": "civil and environmental engineering",
  "civil rural engineering": "civil and rural engineering",
  "civil engineering planning": "civil engineering and planning",
  "computer application business management": "computer application and business management",
  "fire technology and safety": "fire technology and safety",
};

export function branchCodeForSitttrDepartment(
  department: string | null | undefined,
  branches: CatalogLite["branches"],
  courseId: string,
): string | null {
  const raw = (department ?? "").trim();
  if (!raw || raw === "_General") return null;
  const key = normalizeDepartment(raw);
  const aliased = DEPARTMENT_ALIASES[key] ?? key;
  const match = branches
    .filter((b) => b.course_id === courseId)
    .find((b) => {
      const bn = normalizeDepartment(b.name);
      return bn === aliased || bn.replace(/^electronics and communication engineering$/, "electronics and communication") === aliased;
    });
  return match?.code.toUpperCase() ?? null;
}

function humanizeCourseSlug(slug: string): string {
  const small = new Set(["and", "of", "in", "for", "to", "with", "on"]);
  const upper = new Set(["i", "ii", "iii", "iv", "v", "vi", "cad", "cnc", "it", "plc", "cad cam"]);
  return slug
    .split("-")
    .filter(Boolean)
    .map((word, index) => {
      const lower = word.toLowerCase();
      if (upper.has(lower)) return lower.toUpperCase();
      if (index > 0 && small.has(lower)) return lower;
      return lower.charAt(0).toUpperCase() + lower.slice(1);
    })
    .join(" ");
}

/**
 * Parses a SITTTR official mirror manifest (`sitttr-2015.json`,
 * `sitttr-2021.json`, `sitttr-2026.json`).
 *
 * Important upstream properties handled here:
 * 1. The same official PDF is listed once per department (e.g. 1001 appears 86
 *    times). We deduplicate by (documentType, courseCode, sha256) and ALWAYS
 *    download `pdfUrl` (which points at the retained canonical blob), never
 *    `path` (which may be a logical alias — see pdf-deduplication-rollout.md).
 * 2. Some manifests contain cross-revision entries (e.g. sitttr-2021 prefix-2
 *    rows whose pdfUrl points at revision-2015 TED(15) bytes). Obvious
 *    cross-revision blob paths are dropped here; verifyCandidateDocument also
 *    checks extracted PDF markers before anything can be stored.
 */
export function parseSitttrManifest(
  raw: unknown,
  revision: MirroredDiplomaRevision,
  options: {
    catalog: CatalogLite;
    courseId: string;
    targetBranchCodes: ReadonlySet<string>;
    pdfRepoCommit: string;
    indexUrl: string;
    /** Test-only override; production keeps the per-revision circuit-breaker floors. */
    minExpectedCandidates?: number;
  },
): ParsedSourceIndex {
  const manifest = raw as { revision?: unknown; documents?: SitttrManifestDocument[] };
  if (
    !COMMIT_SHA_PATTERN.test(options.pdfRepoCommit) ||
    !manifest ||
    String(manifest.revision) !== revision ||
    !Array.isArray(manifest.documents)
  ) {
    throw new IngestionSourceError(
      "invalid_manifest",
      `SITTTR mirror manifest for Revision ${revision} is invalid or unpinned.`,
    );
  }

  const revisionSubjects = options.catalog.subjects.filter(
    (s) => s.course_id === options.courseId && (s.revision ?? DEFAULT_REVISION) === revision,
  );
  const targetBranchIds = new Set(
    options.catalog.branches
      .filter((b) => b.course_id === options.courseId && options.targetBranchCodes.has(b.code.toUpperCase()))
      .map((b) => b.id),
  );
  const catalogBranchesForCode = (code: string) =>
    revisionSubjects.filter(
      (s) => s.code.toUpperCase() === code && (s.branch_id === null || targetBranchIds.has(s.branch_id)),
    );

  type Group = {
    doc: SitttrManifestDocument;
    code: string;
    documentType: string;
    branchCodes: Set<string>;
    hasGeneralListing: boolean;
    relPath: string;
    officialSourceUrl: string | null;
  };
  const groups = new Map<string, Group>();
  const schemeDocuments: SitttrSchemeDocument[] = [];
  const seenSchemes = new Set<string>();
  let skippedOffDomain = 0;
  let skippedWrongRevision = 0;

  for (const doc of manifest.documents) {
    if (doc.status !== "published") continue;
    if (String(doc.revision) !== revision) {
      skippedWrongRevision += 1;
      continue;
    }
    const documentType = (doc.documentType ?? "").trim();
    if (documentType !== "syllabus" && documentType !== "model-question-paper" && documentType !== "lab-manual") {
      continue;
    }
    const courseCode = (doc.courseCode ?? "").trim();
    const codeMatch = courseCode.match(/^(\d{4}[A-Z]?)(?:-(.+))?$/i);
    if (!codeMatch) {
      // Programme-level rules / handbook / activity points: attach to the
      // revision scheme, never to an arbitrary subject.
      if (
        documentType === "syllabus" &&
        doc.sha256 &&
        /^[a-f0-9]{64}$/.test(doc.sha256) &&
        doc.bytes &&
        doc.bytes > 0 &&
        doc.bytes <= MAX_INGESTION_PDF_BYTES &&
        doc.pdfUrl?.startsWith(`https://raw.githubusercontent.com/${POLY_PMNA_REPO}/main/sitttr/revision-${revision}/`) &&
        !seenSchemes.has(courseCode)
      ) {
        const rel = doc.pdfUrl.slice(`https://raw.githubusercontent.com/${POLY_PMNA_REPO}/main/`.length);
        const pinned = toSafeIngestionUrl(
          `https://raw.githubusercontent.com/${POLY_PMNA_REPO}/${options.pdfRepoCommit}/${rel}`,
          undefined,
          "sitttr_official",
        );
        if (pinned) {
          seenSchemes.add(courseCode);
          schemeDocuments.push({
            revision,
            slug: courseCode || "general",
            sourceUrl: pinned,
            officialSourceUrl: toSafeSitttrOfficialUrl(doc.sourceUrl),
            sha256: doc.sha256,
            bytes: doc.bytes,
          });
        }
      }
      continue;
    }
    if (!doc.bytes || doc.bytes <= 0 || doc.bytes > MAX_INGESTION_PDF_BYTES || !doc.sha256 || !/^[a-f0-9]{64}$/.test(doc.sha256)) {
      skippedOffDomain += 1;
      continue;
    }
    const prefix = `https://raw.githubusercontent.com/${POLY_PMNA_REPO}/main/`;
    if (!doc.pdfUrl?.startsWith(prefix)) {
      skippedOffDomain += 1;
      continue;
    }
    const relPath = doc.pdfUrl.slice(prefix.length);
    const otherRev = relPath.match(/^sitttr\/revision-(\d{4})\//)?.[1];
    if (otherRev && otherRev !== revision) {
      skippedWrongRevision += 1;
      continue;
    }

    const branchCode = branchCodeForSitttrDepartment(doc.department, options.catalog.branches, options.courseId);
    const rawDept = (doc.department ?? "").trim();
    const isGeneral = !rawDept || rawDept === "_General";
    if (!isGeneral && (!branchCode || !options.targetBranchCodes.has(branchCode))) {
      // Out-of-scope department listing of the same official PDF; another row
      // (or a common listing) will carry it if one of our branches uses it.
      continue;
    }

    const code = codeMatch[1].toUpperCase();
    const key = `${documentType}|${code}|${doc.sha256}`;
    const existing = groups.get(key);
    if (existing) {
      if (branchCode) existing.branchCodes.add(branchCode);
      if (isGeneral) existing.hasGeneralListing = true;
      continue;
    }
    const branchCodes = new Set<string>();
    if (branchCode) branchCodes.add(branchCode);
    groups.set(key, {
      doc,
      code,
      documentType,
      branchCodes,
      hasGeneralListing: isGeneral,
      relPath,
      officialSourceUrl: toSafeSitttrOfficialUrl(doc.sourceUrl),
    });
  }

  const candidates: IngestionCandidate[] = [];
  let skippedNoOfficialSyllabus = 0;
  for (const group of groups.values()) {
    const matchingSubjects = catalogBranchesForCode(group.code);
    if (matchingSubjects.length === 0) {
      skippedNoOfficialSyllabus += 1;
      continue;
    }
    const hasUnrestrictedCommonRow = matchingSubjects.some(
      (s) => s.branch_id === null && (s.applicable_branch_ids == null || s.applicable_branch_ids.length === 0),
    );
    const branchIdsInCatalog = new Set([
      ...matchingSubjects.map((s) => s.branch_id).filter((id): id is string => Boolean(id)),
      ...matchingSubjects.flatMap((s) => s.applicable_branch_ids ?? []),
    ]);
    const catalogBranchCodes = new Set(
      options.catalog.branches.filter((b) => branchIdsInCatalog.has(b.id)).map((b) => b.code.toUpperCase()),
    );
    let hintedBranch: string | null = null;
    if (!hasUnrestrictedCommonRow && catalogBranchCodes.size === 1) {
      hintedBranch = [...catalogBranchCodes][0];
    } else if (!group.hasGeneralListing && group.branchCodes.size === 1 && catalogBranchCodes.has([...group.branchCodes][0])) {
      // An explicit single-department listing narrows a code shared with other
      // branches (e.g. Rev 2015 CE-only 4009-c-4009 vs EC/EE 4009-mini-project).
      hintedBranch = [...group.branchCodes][0];
    }

    const pinned = toSafeIngestionUrl(
      `https://raw.githubusercontent.com/${POLY_PMNA_REPO}/${options.pdfRepoCommit}/${group.relPath}`,
      undefined,
      "sitttr_official",
    );
    if (!pinned) {
      skippedOffDomain += 1;
      continue;
    }

    const slugTitle = group.doc.courseCode?.replace(/^\d{4}[A-Z]?-?/i, "") ?? "";
    const title = humanizeCourseSlug(slugTitle);
    const materialType =
      group.documentType === "syllabus"
        ? "syllabus"
        : group.documentType === "lab-manual"
          ? "lab_manual"
          : // Official model papers are the board's curated important-question
            // sets — they populate the Important Questions section (kind
            // important_question) while still verifying via the paper path.
            "important_questions";
    const typeLabel =
      group.documentType === "syllabus"
        ? "Syllabus"
        : group.documentType === "lab-manual"
          ? "Lab Manual"
          : "Model Question Paper";
    const fileName = `${group.code}-rev${revision}-${group.documentType}.pdf`;

    candidates.push({
      source: "sitttr_official",
      revision,
      officialSourceUrl: group.officialSourceUrl,
      sourceUrl: pinned,
      indexUrl: options.indexUrl,
      fileName,
      sourceLabel: `${group.code} ${title} — SITTTR Rev ${revision} ${typeLabel}`.slice(0, 240),
      hint: {
        revision,
        branchCode: hintedBranch,
        branchCodes:
          !group.hasGeneralListing && group.branchCodes.size >= 2 ? [...group.branchCodes].sort() : null,
        subjectCode: group.code,
        materialType,
        examType: group.documentType === "model-question-paper" ? "model" : null,
      },
      expectedSha256: group.doc.sha256!,
      expectedBytes: group.doc.bytes!,
    });
  }

  // Newer revision rollouts may legitimately have fewer in-scope PDFs (e.g.
  // Rev 2026 S1–S2); still circuit-break on an empty / broken manifest.
  const floor = options.minExpectedCandidates ?? (revision === "2026" ? 10 : 30);
  if (candidates.length === 0 || candidates.length < floor) {
    throw new IngestionSourceError(
      "layout_changed",
      `SITTTR Revision ${revision} manifest produced only ${candidates.length} in-scope candidates; aborting rather than treating a changed layout as empty.`,
    );
  }

  return {
    source: "sitttr_official",
    candidates,
    subpageUrls: [],
    skippedOffDomain,
    skippedWrongRevision,
    skippedNoOfficialSyllabus,
    schemeDocuments,
  };
}
