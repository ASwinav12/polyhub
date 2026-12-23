/**
 * Canonical SBTE Kerala / SITTTR curriculum revision identifiers (2015–2026).
 *
 * Verified scheme facts (see docs/SBTE_REVISION_SCHEMES.md):
 * - 2015: Full-time diploma curriculum (also the base curriculum for evening /
 *   part-time programmes until superseded).
 * - 2019: "Revision (2019) P" — SBTE Part-Time diploma admissions from 2019
 *   onwards (official SBTE notification label), NOT a separate full-time
 *   full-curriculum rewrite on SITTTR.
 * - 2021: Full-time Outcome-Based Education (OBE) diploma curriculum from
 *   2021–22 admissions (lateral entry from 2022–23).
 * - 2022: There is NO separate full-time "Revision 2022" diploma curriculum.
 *   SITTTR's "Revision 2022" syllabus is KGCE/KGTE (Kerala Government
 *   Certificate Examination, non-diploma). Students admitted in 2022–23
 *   full-time study Revision 2021.
 * - 2026: Diploma Curriculum Revision 2026 (rolling out from 2026–27, starting
 *   with Semesters 1–2).
 */

export const REVISION_SCHEMES = ["2015", "2019", "2021", "2022", "2026"] as const;
export type RevisionScheme = (typeof REVISION_SCHEMES)[number];

export const DEFAULT_REVISION: RevisionScheme = "2021";

/** Revisions that currently have verified full-time SITTTR diploma PDFs mirrored & hash-pinned. */
export const MIRRORED_DIPLOMA_REVISIONS = ["2015", "2021", "2026"] as const satisfies readonly RevisionScheme[];
export type MirroredDiplomaRevision = (typeof MIRRORED_DIPLOMA_REVISIONS)[number];

/** Revisions that currently have POLY PMNA study-note manifests. */
export const NOTES_REVISIONS = ["2021", "2026"] as const satisfies readonly RevisionScheme[];

export type RevisionAvailability =
  | "verified_available"
  | "part_time_2015_curriculum"
  | "no_diploma_scheme"
  | "rolling_out";

export type RevisionSchemeMeta = {
  code: RevisionScheme;
  label: string;
  shortLabel: string;
  programmeKind: "diploma_full_time" | "diploma_part_time" | "certificate_kgce";
  availability: RevisionAvailability;
  effectiveFrom: string;
  officialIndexUrl: string;
  referenceUrl: string | null;
  summary: string;
};

export const REVISION_SCHEME_META: Record<RevisionScheme, RevisionSchemeMeta> = {
  "2015": {
    code: "2015",
    label: "Revision 2015",
    shortLabel: "Rev 2015",
    programmeKind: "diploma_full_time",
    availability: "verified_available",
    effectiveFrom: "2015–16",
    officialIndexUrl: "https://www.sitttrkerala.ac.in/index.php?r=site%2Fdiploma-syllabus&scheme=REV2015",
    referenceUrl: "https://sitttrkerala.ac.in/index.php?r=site%2Fdiploma-modelqp&scheme=REV2015",
    summary:
      "Full-time diploma curriculum introduced from 2015–16 (TED (15) / 100-mark pattern). Official SITTTR syllabi and model question papers are verified and stored under Rev 2015 only.",
  },
  "2019": {
    code: "2019",
    label: "Revision 2019 (Part-Time P)",
    shortLabel: "Rev 2019 (P)",
    programmeKind: "diploma_part_time",
    availability: "part_time_2015_curriculum",
    effectiveFrom: "2019–20 (Part-Time)",
    officialIndexUrl: "https://www.sitttrkerala.ac.in/index.php?r=site%2Fdiploma-syllabus&scheme=REV2015",
    referenceUrl: "https://www.sbte.kerala.gov.in/downloadAttachment/359e4ebd-05b9-4ab7-98bb-3dd9d5767a96",
    summary:
      "SBTE labels Part-Time diploma admissions from 2019 onwards as 'Revision (2019) P'. Part-Time programmes follow the Revision 2015 curriculum structure; only documents explicitly verified as Part-Time / Revision (2019) P are filed here — full-time Rev 2015 files are never relabelled.",
  },
  "2021": {
    code: "2021",
    label: "Revision 2021",
    shortLabel: "Rev 2021",
    programmeKind: "diploma_full_time",
    availability: "verified_available",
    effectiveFrom: "2021–22 (Lateral Entry 2022–23)",
    officialIndexUrl: "https://www.sitttrkerala.ac.in/index.php?r=site%2Fdiploma-syllabus&scheme=REV2021",
    referenceUrl: "https://sitttrkerala.ac.in/syllabus/rev2021/rules-rev2021.pdf",
    summary:
      "Outcome-Based Education (OBE) full-time diploma curriculum from 2021–22 admissions, including 2022–23 and 2023–25 full-time batches (TED (21) / 75-mark module-outcome pattern).",
  },
  "2022": {
    code: "2022",
    label: "Revision 2022 (KGCE Certificate)",
    shortLabel: "2022 (KGCE)",
    programmeKind: "certificate_kgce",
    availability: "no_diploma_scheme",
    effectiveFrom: "2022–23 (KGCE only)",
    officialIndexUrl: "https://sitttrkerala.ac.in/syllabus/kgce-2022/SYL-CT.pdf",
    referenceUrl: "https://sitttrkerala.ac.in/syllabus/rev2021/rules-rev2021.pdf",
    summary:
      "No separate full-time Diploma 'Revision 2022' exists: 2022–23 full-time diploma admissions follow Revision 2021. SITTTR's Revision 2022 syllabus is KGCE/KGTE (certificate level, NSQF 4), kept strictly separate from diploma resources.",
  },
  "2026": {
    code: "2026",
    label: "Revision 2026",
    shortLabel: "Rev 2026",
    programmeKind: "diploma_full_time",
    availability: "rolling_out",
    effectiveFrom: "2026–27",
    officialIndexUrl: "https://www.sitttrkerala.ac.in/index.php?r=site%2Fdiploma-syllabus&scheme=REV2026",
    referenceUrl: "https://sitttrkerala.ac.in/syllabus/rev2026/diploma-curriculum-2026-rules-and-regulations.pdf",
    summary:
      "Diploma Curriculum Revision 2026 rolling out from 2026–27. Only courses with an official SITTTR Revision 2026 syllabus (currently Semesters 1–2 core) are accepted; speculative notes for unreleased semesters are rejected.",
  },
};

export const REVISION_LABELS: Record<string, string> = Object.fromEntries(
  REVISION_SCHEMES.map((code) => [code, REVISION_SCHEME_META[code].shortLabel]),
);

export function isRevisionScheme(value: unknown): value is RevisionScheme {
  return typeof value === "string" && (REVISION_SCHEMES as readonly string[]).includes(value);
}

export function parseRevisionScheme(value: unknown): RevisionScheme | null {
  if (isRevisionScheme(value)) return value;
  if (typeof value !== "string") return null;
  const normalized = value.trim().toLowerCase().replace(/^rev(?:ision)?[-_.\s]*/, "");
  return isRevisionScheme(normalized) ? normalized : null;
}

export function revisionBadgeLabel(revision: string | null | undefined): string {
  if (revision && REVISION_LABELS[revision]) return REVISION_LABELS[revision];
  return revision ? `Rev ${revision}` : REVISION_LABELS[DEFAULT_REVISION];
}

export type ExplicitRevisionMarker = {
  revision: RevisionScheme;
  pattern: string;
  partTime: boolean;
  certificate: boolean;
};

const MARKER_RULES: { revision: RevisionScheme; label: string; regex: RegExp }[] = [
  {
    revision: "2026",
    label: "Revision 2026",
    regex:
      /\bdiploma\s+curriculum\s+revision\s*[-–:.]?\s*2026\b|\brevision\s*[-–:.]?\s*2026\b|\brev(?:ision)?[_.\s-]*2026\b|\bR\s*E\s*V\s*I\s*S\s*I\s*O\s*N\s*2\s*0\s*2\s*6\b|\bTED\s*\(\s*26\s*\)|\bscheme\s*[-–:.]?\s*2026\b/i,
  },
  {
    revision: "2021",
    label: "Revision 2021 / TED (21)",
    regex:
      /\bTED\s*\(\s*21\s*\)|\bTE\s*\(\s*21\s*\)|\brevision\s*[-–:.]?\s*2021\b|\brev(?:ision)?[_.\s-]*2021\b|\bOBE\s+Revision\s+2021\b|\bscheme\s*[-–:.]?\s*2021\b/i,
  },
  {
    revision: "2015",
    label: "Revision 2015 / TED (15)",
    regex:
      /\bTED\s*\(\s*15\s*\)|\bTE\s*\(\s*15\s*\)|\brevision\s*[-–:.]?\s*2015\b|\brev(?:ision)?[_.\s-]*2015\b|\bscheme\s*[-–:.]?\s*2015\b/i,
  },
  {
    revision: "2019",
    label: "Revision (2019) P",
    regex: /\brevision\s*\(\s*2019\s*\)\s*P\b|\brevision\s*[-–:.]?\s*2019\s*\(?\s*P(?:art[\s-]*Time)?\)?\b/i,
  },
];

export const PART_TIME_PATTERN = /\bpart[\s-]*time\b|\brevision\s*\(\s*2019\s*\)\s*P\b|\bevening\s+diploma\b/i;
export const KGCE_PATTERN = /\bKGCE\b|\bKGTE\b|\bKERALA\s+GOVERNMENT\s+CERTIFICATE\s+EXAMINATION\b/i;

/**
 * Scans PDF text for explicit curriculum scheme markers. Callers pass page-1
 * text first (authoritative header) and a wider opening window second so a
 * later comparison table ("earlier Revision 2015") cannot override a clear
 * page-1 "TED (21)" header.
 */
/**
 * True when a scheme mention at `index` is negated ("No Revision 2021 course
 * content has been merged", "without TED (21)", "does not use Revision 2026").
 * Upstream handbooks state the scheme they were built from precisely by
 * denying the others; counting those denials as real markers quarantined
 * genuine POLY PMNA notes as `wrong_revision` (conflicting markers).
 */
const NEGATOR_BEFORE_MARKER =
  /\b(?:no|not|never|without|excluding|free\s+of|does\s+not|do\s+not|did\s+not|doesn't|don't)\b[^.;\n]{0,48}$/i;

function isNegatedMention(text: string, index: number): boolean {
  return NEGATOR_BEFORE_MARKER.test(text.slice(Math.max(0, index - 56), index));
}

function hasUnnegatedMatch(regex: RegExp, text: string): boolean {
  const global = new RegExp(regex.source, `${regex.flags.includes("g") ? regex.flags : `${regex.flags}g`}`);
  for (const match of text.matchAll(global)) {
    if (!isNegatedMention(text, match.index)) return true;
  }
  return false;
}

export function detectExplicitRevisionMarkers(text: string): ExplicitRevisionMarker[] {
  const found: ExplicitRevisionMarker[] = [];
  const partTime = PART_TIME_PATTERN.test(text);
  const certificate = KGCE_PATTERN.test(text) && /\b2022\b/.test(text);
  if (certificate) {
    found.push({ revision: "2022", pattern: "KGCE/KGTE Revision 2022", partTime: false, certificate: true });
  }
  for (const rule of MARKER_RULES) {
    if (!hasUnnegatedMatch(rule.regex, text)) continue;
    // A Part-Time TED (15) / Revision (2019) P paper belongs to 2019 (P), not
    // full-time 2015 — unless it also carries an explicit 2021/2026 header.
    if (rule.revision === "2019") {
      if (!found.some((m) => m.revision === "2019")) {
        found.push({ revision: "2019", pattern: rule.label, partTime: true, certificate: false });
      }
      continue;
    }
    if (partTime && rule.revision === "2015" && !found.some((m) => m.revision === "2021" || m.revision === "2026")) {
      if (!found.some((m) => m.revision === "2019")) {
        found.push({ revision: "2019", pattern: `${rule.label} (Part-Time)`, partTime: true, certificate: false });
      }
      continue;
    }
    if (!found.some((m) => m.revision === rule.revision)) {
      found.push({ revision: rule.revision, pattern: rule.label, partTime, certificate: false });
    }
  }
  return found;
}

/**
 * True when a catalog subject or resource applies to `branchId`:
 * - single-branch row: branch_id === branchId
 * - unrestricted COMMON row: branch_id NULL and applicable_branch_ids NULL
 * - shared 2–4-branch row: branch_id NULL and branchId in applicable_branch_ids
 */
export function branchScopeMatches(
  item: { branch_id?: string | null; applicable_branch_ids?: string[] | null },
  branchId: string | null | undefined,
): boolean {
  if (!branchId) return true;
  if (item.branch_id) return item.branch_id === branchId;
  return item.applicable_branch_ids == null || item.applicable_branch_ids.includes(branchId);
}

export type BranchScopeItem = {
  branch?: { name: string; code: string } | null;
  branch_id?: string | null;
  applicable_branch_ids?: string[] | null;
};

/**
 * Human-readable branch scope for badges and descriptions:
 * single branch -> "Computer Engineering (CT)", shared -> "CE · ME", common -> "All branches".
 */
export function branchScopeLabel(
  item: BranchScopeItem,
  branches: readonly { id: string; code: string; name?: string }[] = [],
): string {
  if (item.branch?.name) return `${item.branch.name} (${item.branch.code})`;
  if (item.branch_id) {
    const b = branches.find((br) => br.id === item.branch_id);
    if (b) return b.name ? `${b.name} (${b.code})` : b.code;
  }
  const scoped = item.applicable_branch_ids;
  if (!scoped || scoped.length === 0) return "All branches";
  const codes = scoped
    .map((id) => branches.find((b) => b.id === id)?.code)
    .filter((code): code is string => Boolean(code))
    .sort();
  return codes.length > 0 ? `Shared: ${codes.join(" · ")}` : `${scoped.length} branches`;
}

/** Display label for a DB revision string, falling back to the default scheme. */
export function revisionTitle(value: string | null | undefined): string {
  const parsed = parseRevisionScheme(value) ?? DEFAULT_REVISION;
  return REVISION_SCHEME_META[parsed].label;
}
