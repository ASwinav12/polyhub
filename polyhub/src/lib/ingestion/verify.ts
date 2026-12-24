import {
  MONTH_NAMES,
  classifyDocument,
  extractExamSessionFromText,
  hasBoardExamHeader,
  normalizeText,
  type CatalogLite,
  type ExamType,
  type SubjectLite,
} from "@/lib/analysis/classify";
import { EXAM_TYPE_LABELS, MATERIAL_TYPE_LABELS } from "@/lib/constants";
import { INGESTION_SOURCES } from "@/lib/ingestion/config";
import {
  buildDedupKey,
  candidateRevision,
  isIngestibleMaterialType,
  resourceKindForMaterialType,
  type IngestibleMaterialType,
  type IngestionCandidate,
  type QuarantineReason,
  type VerifiedResource,
} from "@/lib/ingestion/shared";
import {
  DEFAULT_REVISION,
  REVISION_SCHEME_META,
  detectExplicitRevisionMarkers,
  revisionBadgeLabel,
  type RevisionScheme,
} from "@/lib/revisions";

const LOCAL_STOPWORDS = new Set([
  "and", "the", "for", "of", "in", "to", "a", "an", "with", "on", "basic", "introduction",
]);

const ROMAN_EQUIVALENTS: Record<string, string> = { i: "1", ii: "2", iii: "3", iv: "4", v: "5", vi: "6" };

function titleTokens(value: string): string[] {
  return normalizeText(value)
    .split(" ")
    .map((token) => ROMAN_EQUIVALENTS[token] ?? token)
    .filter((token) => (token.length > 1 || /^\d$/.test(token)) && !LOCAL_STOPWORDS.has(token))
    .map((token) => {
      if (token === "laboratory") return "lab";
      if (token === "analogue") return "analog";
      return token.length > 4 && !token.endsWith("ss") && token.endsWith("s") ? token.slice(0, -1) : token;
    });
}

function similarity(subjectName: string, openingTokens: Set<string>): number {
  const expected = [...new Set(titleTokens(subjectName))];
  if (expected.length === 0) return 0;
  const hits = expected.filter((token) => openingTokens.has(token)).length;
  return hits / expected.length;
}

export type VerificationResult =
  | { ok: true; resource: VerifiedResource }
  | { ok: false; code: QuarantineReason; message: string; subjectCode?: string | null; title?: string | null };

const MARKS_75_PATTERN = /\bm\s*ax(?:imum)?\.?[\s]*marks\s*[:.\-–]?\s*75\b/i;
const MARKS_100_PATTERN = /\bm\s*ax(?:imum)?\.?[\s]*marks\s*[:.\-–]?\s*100\b/i;
const LEGACY_2010_PATTERN = /\bT(?:ED|E)\s*\(\s*10\s*\)|\brevision\s*[-–:(\s]*2010\b/i;
const OBE_PATTERN = /\bM\s?[1-6]\s?\.\s?0[1-9]\b|\bMO\s?[1-6]\s?\.\s?0[1-9]\b|\bmodule\s+outcome\b/i;

/** Removes every scheme label (incl. spaced-out cover art) before matching 4-digit course codes. */
export function maskSchemeLabels(value: string): string {
  return value
    .replace(/\bR\s*E\s*V\s*I\s*S\s*I\s*O\s*N\s*2\s*0\s*\d\s*\d\b/gi, " ")
    .replace(/\bdiploma\s+curriculum\s+revision\s*[-–:.]?\s*20\d{2}\b/gi, " ")
    .replace(/\brevision\s*\(\s*20\d{2}\s*\)\s*P?\b/gi, " ")
    .replace(/\brevision\s*[-–:.]?\s*20\d{2}\b/gi, " ")
    .replace(/\brev(?:ision)?[_.\s-]*20\d{2}\b/gi, " ")
    .replace(/\bscheme\s*[-–:.]?\s*20\d{2}\b/gi, " ")
    .replace(/\b(?:TED|TE)\s*\(\s*\d{2}\s*\)/gi, " ");
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function hasSyllabusLayout(revision: RevisionScheme, firstPage: string, opening: string): boolean {
  if (revision === "2015" || revision === "2019") {
    return (
      /\b(?:course\s+)?title\s*:/i.test(firstPage) &&
      (/\b(?:periods?|days)\s*\/?\s*(?:per\s+)?(?:week|semester)\b/i.test(firstPage) ||
        /\bcredits?\s*:/i.test(firstPage)) &&
      /\btime\s+schedule\b|\bcourse\s+structure\b|\bmodule\b|\blist\s+of\s+experiments\b|\b(?:general|specific|course)\s+outcomes?\b|\bpart\s+i\b|\bguidelines?\b|\b(?:course\s+)?objectives?\b|\bgeneral\s+information\b|\bon\s+completion\s+of\s+the\s+course\b/i.test(
        opening,
      )
    );
  }
  if (revision === "2026") {
    return (
      /\bcourse\s+description\b/i.test(firstPage) &&
      /\bcourse\s+title\b/i.test(firstPage) &&
      /\b(?:type\s+of\s+course|contact\s+hours?)\b/i.test(opening)
    );
  }
  // Revision 2021 OBE syllabus layout.
  return (
    /\bcourse\s+code\s*:/i.test(firstPage) &&
    /\bcourse\s+title\s*:/i.test(firstPage) &&
    /(?:\bperiods?\s+per\s+week\b|\bcourse\s+(?:outcomes?|objectives?)\b|\bprogram\s*:)/i.test(opening)
  );
}

function earliestSittingAllowed(revision: RevisionScheme, examYear: number, monthIndex: number): boolean {
  switch (revision) {
    case "2015":
      return examYear > 2015 || (examYear === 2015 && (monthIndex < 0 || monthIndex >= 9));
    case "2019":
      return examYear > 2019 || (examYear === 2019 && (monthIndex < 0 || monthIndex >= 9));
    case "2021":
      return examYear > 2021 || (examYear === 2021 && (monthIndex < 0 || monthIndex >= 10));
    case "2022":
      return examYear >= 2022;
    case "2026":
      return examYear > 2026 || (examYear === 2026 && (monthIndex < 0 || monthIndex >= 9));
  }
}

function withRevisionSuffix(baseTitle: string, revision: RevisionScheme): string {
  const suffix = ` · ${revisionBadgeLabel(revision)}`;
  const cleaned = baseTitle.replace(/\s+/g, " ").trim();
  return `${cleaned.slice(0, Math.max(3, 160 - suffix.length)).trimEnd()}${suffix}`;
}

export function verifyCandidateDocument({
  candidate,
  text,
  pageCount,
  catalog,
  courseId,
}: {
  candidate: IngestionCandidate;
  text: string;
  pageCount: number;
  catalog: CatalogLite;
  courseId: string;
}): VerificationResult {
  const revision = candidateRevision(candidate);
  const revisionLabel = REVISION_SCHEME_META[revision].label;
  const trimmed = text.trim();
  if (trimmed.length < 60) {
    return {
      ok: false,
      code: "no_extractable_text",
      message:
        "PDF has little or no extractable text (likely scanned images); held for manual review instead of guessing from the filename.",
    };
  }

  const opening = text.slice(0, 3000);
  const firstPage = text.slice(0, 1500);

  // --- 1. Revision isolation gate -------------------------------------------
  // Page-1 markers are authoritative. Only when page 1 has no explicit scheme
  // marker do we consult the wider opening window (so a later comparison table
  // mentioning an older scheme cannot override a clear page-1 header).
  const page1Markers = detectExplicitRevisionMarkers(firstPage);
  const openingMarkers = detectExplicitRevisionMarkers(opening);
  if (page1Markers.length > 1) {
    return {
      ok: false,
      code: "wrong_revision",
      message: `Conflicting curriculum scheme markers on page 1 (${page1Markers.map((m) => m.pattern).join(", ")}).`,
    };
  }
  const headerMarker = page1Markers[0] ?? null;
  const effectiveMarker = headerMarker ?? openingMarkers[0] ?? null;
  if (effectiveMarker && effectiveMarker.revision !== revision) {
    return {
      ok: false,
      code: "wrong_revision",
      message: `Listed under ${revisionLabel}, but the PDF declares ${REVISION_SCHEME_META[effectiveMarker.revision].label} (${effectiveMarker.pattern}). Refused to mix revisions.`,
    };
  }
  if (!headerMarker && openingMarkers.some((m) => m.revision !== revision)) {
    const other = openingMarkers.find((m) => m.revision !== revision)!;
    return {
      ok: false,
      code: "wrong_revision",
      message: `Unmarked page 1 followed by a ${REVISION_SCHEME_META[other.revision].label} marker (${other.pattern}); cannot confirm ${revisionLabel}.`,
    };
  }
  const looksLikePaper =
    candidate.hint.materialType === "question_paper" || /\bTED\s*\(|\bdiploma\s+examination\b|\bmodel\s+question\s+paper\b/i.test(firstPage.slice(0, 400));
  if (looksLikePaper && LEGACY_2010_PATTERN.test(firstPage.slice(0, 400))) {
    return {
      ok: false,
      code: "wrong_revision",
      subjectCode: candidate.hint.subjectCode ?? null,
      message: `Listed under ${revisionLabel}, but page 1 declares legacy Revision 2010 (TED (10)); refused to mix schemes.`,
    };
  }
  const hasExplicitTargetMarker = effectiveMarker?.revision === revision;

  // Upstream auto-generates speculative handbooks for unreleased Rev 2026
  // semesters (0 credits / template "REV_4 - 6 months per semester" titles).
  if (revision === "2026") {
    if (/\brevision\s*:\s*REV_\d/i.test(firstPage) || /\btitle\s*:\s*\d+\s*-\s*\d+\s+months\s+per\s+semester\b/i.test(firstPage)) {
      return {
        ok: false,
        code: "wrong_revision",
        message: "Upstream template/placeholder handbook (non-course title); not an official Revision 2026 subject.",
      };
    }
    if (/\bsemester\s+(?:iii|iv|v|vi|[3-6])\b/i.test(firstPage) && /\b0\s+credits\b/i.test(firstPage)) {
      return {
        ok: false,
        code: "wrong_revision",
        message: "Speculative Revision 2026 handbook for an unreleased semester (0 credits); official SITTTR syllabus not yet published.",
      };
    }
  }

  // --- 2. Revision-scoped subject classification ----------------------------
  const suggestion = classifyDocument({
    text,
    fileName: candidate.fileName,
    catalog,
    courseId,
    hint: candidate.hint,
    revision,
  });

  if (suggestion.branchAmbiguous) {
    const codes = catalog.branches
      .filter((b) => suggestion.candidateBranchIds.includes(b.id))
      .map((b) => b.code)
      .join(", ");
    return {
      ok: false,
      code: "branch_ambiguous",
      subjectCode: suggestion.subjectCode ?? candidate.hint.subjectCode ?? null,
      title: suggestion.title,
      message: `Course code is shared across branches (${codes}) in ${revisionLabel} and the PDF/source path did not identify one programme.`,
    };
  }

  if (!suggestion.subjectId || !suggestion.semesterId) {
    return {
      ok: false,
      code: "subject_not_in_catalog",
      subjectCode: candidate.hint.subjectCode ?? null,
      title: suggestion.title,
      message: `Could not match an active ${revisionLabel} subject in the PolyHub catalog.`,
    };
  }

  const courseSubjects = catalog.subjects.filter(
    (s) => s.course_id === courseId && (s.revision ?? DEFAULT_REVISION) === revision,
  );
  const subject = courseSubjects.find((s) => s.id === suggestion.subjectId)!;
  const pdfOnlyTokens = new Set(titleTokens(firstPage));
  const titleScore = similarity(subject.name, pdfOnlyTokens);
  const hintedCode = candidate.hint.subjectCode?.toUpperCase() ?? null;
  const maskedFirstPage = maskSchemeLabels(firstPage);
  const codeInPdf = new RegExp(
    hintedCode === subject.code.toUpperCase()
      ? `\\b${escapeRegExp(subject.code)}[a-z]?\\b`
      : `\\b${escapeRegExp(subject.code)}\\b`,
    "i",
  ).test(maskedFirstPage);

  // Detect cross-revision collisions and upstream filename typos: if the PDF's
  // first page clearly names a DIFFERENT catalog subject than the matched code,
  // quarantine rather than filing it under the wrong course.
  let competing: { subject: SubjectLite; score: number } | null = null;
  const seenNames = new Set<string>();
  for (const other of courseSubjects) {
    const nameKey = normalizeText(other.name);
    if (seenNames.has(nameKey)) continue;
    seenNames.add(nameKey);
    const score = similarity(other.name, pdfOnlyTokens);
    if (score > (competing?.score ?? 0)) competing = { subject: other, score };
  }
  if (
    competing &&
    normalizeText(competing.subject.name) !== normalizeText(subject.name) &&
    competing.score >= 0.8 &&
    competing.score > titleScore + 0.15
  ) {
    return {
      ok: false,
      code: "subject_mismatch",
      subjectCode: subject.code,
      title: suggestion.title,
      message: `Code/hint points to ${subject.code} (${subject.name}), but the PDF header reads "${competing.subject.name}" (${competing.subject.code}).`,
    };
  }

  // Unmarked cross-revision English collision (1001 has a different title in
  // 2015, 2021 and 2026 even when a third-party note omits its scheme label).
  if (
    revision === "2021" &&
    subject.code === "1001" &&
    /english\s+for\s+technical\s+communication/i.test(firstPage) &&
    !/\bcommunication\s+skills\b/i.test(firstPage)
  ) {
    return {
      ok: false,
      code: "wrong_revision",
      subjectCode: subject.code,
      message: "Header reads 'English for Technical Communication' (Revision 2026), not Revision 2021 Communication Skills in English.",
    };
  }

  if (titleScore < 0.6 && !codeInPdf) {
    return {
      ok: false,
      code: "subject_mismatch",
      subjectCode: subject.code,
      title: suggestion.title,
      message: `Neither the course code nor enough of "${subject.name}" appears on the first page.`,
    };
  }

  // --- 3. Material type ------------------------------------------------------
  const isOfficialSitttr = candidate.source === "sitttr_official";
  const hintedType = candidate.hint.materialType ?? null;
  const rawMaterialType =
    candidate.source === "polypmna_notes"
      ? // Notes handbooks contain a sample model paper section; source + header decide.
        "study_notes"
      : isOfficialSitttr && (hintedType === "syllabus" || hintedType === "lab_manual" || hintedType === "question_paper" || hintedType === "important_questions")
        ? hintedType
        : (suggestion.materialType ?? hintedType ?? "study_notes");
  if (!isIngestibleMaterialType(rawMaterialType)) {
    return {
      ok: false,
      code: "low_confidence",
      subjectCode: subject.code,
      message: `Unrecognised material type "${rawMaterialType}".`,
    };
  }
  const materialType: IngestibleMaterialType = rawMaterialType;
  const kind = resourceKindForMaterialType(materialType);
  const obePaper = MARKS_75_PATTERN.test(firstPage) && OBE_PATTERN.test(text.slice(0, 6000));
  const boardHeader = hasBoardExamHeader(firstPage);
  const evidence: string[] = [];
  if (hasExplicitTargetMarker && effectiveMarker) {
    evidence.push(`Explicit ${effectiveMarker.pattern} marker in the PDF.`);
  }

  let examType: ExamType | null = null;
  let examSession: string | null = null;
  let examYear: number | null = null;

  // Model papers verify as papers (exam type / sitting / scheme gates) even
  // when they are published as important questions (SITTTR model papers).
  if (kind === "paper" || materialType === "important_questions") {
    examType = suggestion.examType ?? candidate.hint.examType ?? null;
    if (!examType) {
      return {
        ok: false,
        code: "missing_exam_session",
        subjectCode: subject.code,
        message: "Could not determine whether the paper is Regular, Supplementary, Improvement or Model.",
      };
    }

    if (examType === "model") {
      examSession = "Model Question Paper";
      // previous_year_papers.exam_year is NOT NULL; the revision year denotes
      // the curriculum model paper (no board sitting took place). The scheme is
      // separately and authoritatively stored in `revision`.
      examYear = Number(revision);
    } else {
      const fromHeader = extractExamSessionFromText(firstPage);
      const headerYears = [...maskSchemeLabels(firstPage).matchAll(/\b((?:19|20)\d{2})\b/g)]
        .map((m) => Number(m[1]))
        .filter((y) => ![2015, 2019, 2021, 2022, 2026].includes(y) || fromHeader?.year === y);
      if (fromHeader) {
        examSession = `${fromHeader.month} ${fromHeader.year}`;
        examYear = fromHeader.year;
      } else if (candidate.hint.sessionMonth && candidate.hint.sessionYear) {
        const conflicts = headerYears.some((y) => y !== candidate.hint.sessionYear);
        if (!conflicts && (boardHeader || hasExplicitTargetMarker)) {
          examSession = `${candidate.hint.sessionMonth} ${candidate.hint.sessionYear}`;
          examYear = candidate.hint.sessionYear;
          evidence.push(`Exam session ${examSession} taken from verified source listing/filename.`);
        }
      }
      if (!examSession || !examYear) {
        return {
          ok: false,
          code: "missing_exam_session",
          subjectCode: subject.code,
          message: `Board examination month and year could not be confirmed from the PDF header or source listing (file "${candidate.fileName}"${candidate.hint.sessionMonth || candidate.hint.sessionYear ? `; listing hinted ${candidate.hint.sessionMonth ?? "?"} ${candidate.hint.sessionYear ?? "?"}` : "; listing gave no month/year"}).`,
        };
      }
      const monthIndex = MONTH_NAMES.indexOf(examSession.split(" ")[0].toLowerCase() as (typeof MONTH_NAMES)[number]);
      if (!earliestSittingAllowed(revision, examYear, monthIndex)) {
        return {
          ok: false,
          code: "wrong_revision",
          subjectCode: subject.code,
          message: `Sitting ${examSession} predates the first ${revisionLabel} board examination.`,
        };
      }
    }

    let schemeConfirmed = hasExplicitTargetMarker;
    if (!schemeConfirmed) {
      const pinnedOfficialModel =
        candidate.source === "sitttr_official" && Boolean(candidate.expectedSha256) && examType === "model";
      if (revision === "2021" && (obePaper || (pinnedOfficialModel && MARKS_75_PATTERN.test(firstPage) && titleScore >= 0.8))) {
        schemeConfirmed = true;
        evidence.push(
          obePaper
            ? "Revision 2021 OBE pattern (75 marks with module outcomes)."
            : "Hash-pinned SITTTR Revision 2021 model paper (75-mark layout + exact course title).",
        );
      } else if (
        (revision === "2015" || revision === "2019") &&
        MARKS_100_PATTERN.test(firstPage) &&
        (boardHeader || (pinnedOfficialModel && titleScore >= 0.8))
      ) {
        schemeConfirmed = true;
        evidence.push("Revision 2015 100-mark examination layout confirmed.");
      } else if (revision === "2026" && boardHeader && /\bmax(?:imum)?\.?\s*marks\b/i.test(firstPage)) {
        schemeConfirmed = true;
        evidence.push("Diploma examination header consistent with Revision 2026 listing.");
      }
    } else if (obePaper) {
      evidence.push("75-mark module-outcome layout confirmed.");
    }
    if (!schemeConfirmed) {
      return {
        ok: false,
        code: "wrong_revision",
        subjectCode: subject.code,
        message: `No positive ${revisionLabel} evidence on the question paper header.`,
      };
    }
    if (titleScore < 0.6 && !hasExplicitTargetMarker && !codeInPdf) {
      return {
        ok: false,
        code: "subject_mismatch",
        subjectCode: subject.code,
        message: `Subject title "${subject.name}" was not confirmed on the paper header.`,
      };
    }
  } else if (materialType === "syllabus") {
    const layoutOk = hasSyllabusLayout(revision, firstPage, opening);
    if (!layoutOk) {
      return {
        ok: false,
        code: "low_confidence",
        subjectCode: subject.code,
        message: `Document did not match the official ${revisionLabel} course-syllabus layout.`,
      };
    }
    // Official syllabi without a printed scheme year (all Rev 2015 and many
    // Rev 2021 SITTTR course PDFs) are confirmed by exact official title + code
    // + revision-specific layout + absence of any other scheme marker.
    // Exception: SITTTR's Rev 2026 bridge course "Digital 101" leaves the
    // `Course Code` field blank on page 1; accept only when the bytes come from
    // the hash-pinned SITTTR mirror, `Course Code` is visibly blank, and the
    // 100% title match is unique across the entire revision catalog.
    const blankOfficialCourseCode =
      !codeInPdf &&
      candidate.source === "sitttr_official" &&
      Boolean(candidate.expectedSha256) &&
      /\bcourse\s+code\s*(?::\s*)?(?:course\s+title\b|semester\b|type\s+of\s+course\b|credits\b)/i.test(firstPage) &&
      titleScore >= 0.99 &&
      courseSubjects.filter((s) => normalizeText(s.name) === normalizeText(subject.name)).length === 1;
    if (blankOfficialCourseCode) {
      evidence.push("Hash-pinned SITTTR syllabus has a blank Course Code field; unique 100% official title match confirmed.");
    } else if (
      !hasExplicitTargetMarker &&
      !(codeInPdf && titleScore >= (candidate.source === "sitttr_official" && candidate.expectedSha256 ? 0.66 : 0.8))
    ) {
      return {
        ok: false,
        code: "subject_mismatch",
        subjectCode: subject.code,
        message: `Unmarked syllabus must confirm both course code ${subject.code} and official title "${subject.name}" on page 1 (title match ${(titleScore * 100).toFixed(0)}%).`,
      };
    }
    if (titleScore < 0.6) {
      return {
        ok: false,
        code: "subject_mismatch",
        subjectCode: subject.code,
        message: `Syllabus title did not match official ${revisionLabel} title "${subject.name}".`,
      };
    }
    evidence.push(`Official ${revisionLabel} syllabus layout, course code and title verified.`);
  } else if (materialType === "lab_manual") {
    const isSitttrManual =
      /\blab(?:oratory)?\s+manual\b/i.test(opening) &&
      (/\bSITTTR\b|\bSTATE\s+INSTITUTE\s+OF\s+TECHNICAL\s+TEACHERS/i.test(opening) || isOfficialSitttr);
    if (!isSitttrManual || (!codeInPdf && titleScore < 0.75)) {
      return {
        ok: false,
        code: "subject_mismatch",
        subjectCode: subject.code,
        message: `Lab manual header did not confirm course ${subject.code} ("${subject.name}") and an official lab-manual title.`,
      };
    }
    evidence.push("Official lab manual header, course code and practical title verified.");
  } else {
    // Study notes / important questions / reference PDFs.
    if (revision === "2026") {
      // Rev 2026 notes MUST carry an explicit Revision 2026 marker + verified
      // official SITTTR course code (upstream short cover titles are allowed).
      if (!hasExplicitTargetMarker || !codeInPdf) {
        return {
          ok: false,
          code: "wrong_revision",
          subjectCode: subject.code,
          message: "Revision 2026 study notes must state Revision 2026 and the official SITTTR course code on page 1.",
        };
      }
      if (titleScore < 0.3) {
        return {
          ok: false,
          code: "subject_mismatch",
          subjectCode: subject.code,
          message: `Revision 2026 notes header did not reflect "${subject.name}".`,
        };
      }
      if (titleScore < 0.85) {
        evidence.push(`Course code ${subject.code} cross-checked against official SITTTR Revision 2026 syllabus (concise cover title).`);
      }
    } else {
      if (titleScore < 0.85 && !hasExplicitTargetMarker) {
        return {
          ok: false,
          code: "subject_mismatch",
          subjectCode: subject.code,
          message: `Study material header did not confirm the catalog title "${subject.name}".`,
        };
      }
      const courseLabelled =
        codeInPdf ||
        new RegExp(`course\\s*(?:code|name|title)[^\\n]{0,60}\\b${escapeRegExp(subject.code)}\\b`, "i").test(firstPage) ||
        hasExplicitTargetMarker;
      if (!courseLabelled) {
        return {
          ok: false,
          code: "low_confidence",
          subjectCode: subject.code,
          message: `Study material did not state its course code or ${revisionLabel} scheme on page 1.`,
        };
      }
    }
    if (codeInPdf) evidence.push(`Course code ${subject.code} confirmed on page 1.`);
  }

  if (hintedCode && hintedCode !== subject.code.toUpperCase()) {
    const hintedCodePrintedInPdf = new RegExp(`\\b${escapeRegExp(hintedCode)}\\b`, "i").test(maskedFirstPage);
    const uniqueCodeInCatalog =
      new Set(courseSubjects.filter((s) => s.code.toUpperCase() === subject.code.toUpperCase()).map((s) => s.branch_id ?? "common"))
        .size === 1;
    if (titleScore < 0.99 || hintedCodePrintedInPdf || !uniqueCodeInCatalog) {
      return {
        ok: false,
        code: "subject_mismatch",
        subjectCode: subject.code,
        message: `Source hinted course ${hintedCode} but content matched ${subject.code} (${subject.name}).`,
      };
    }
    evidence.push(
      `Upstream listing code ${hintedCode} corrected to ${subject.code} from an exact first-page title match.`,
    );
  }

  const semester = catalog.semesters.find((s) => s.id === suggestion.semesterId)!;
  const branch = subject.branch_id ? (catalog.branches.find((b) => b.id === subject.branch_id) ?? null) : null;
  const sourceConfig = INGESTION_SOURCES[candidate.source];
  const examLabel = examType ? (EXAM_TYPE_LABELS[examType] ?? examType) : null;

  let baseTitle: string;
  if ((kind === "paper" || materialType === "important_questions") && examType === "model") {
    const scope = `${candidate.fileName}\n${firstPage.slice(0, 500)}`;
    const hasSet1 = /\bset\s*[-–:]?\s*1\b/i.test(scope);
    const hasSet2 = /\bset\s*[-–:]?\s*2\b/i.test(`${candidate.fileName}\n${text.slice(0, 12000)}`);
    const setSuffix = hasSet1 && hasSet2 ? " (Sets 1 & 2)" : hasSet1 ? " (Set 1)" : hasSet2 ? " (Set 2)" : "";
    baseTitle = `${subject.code} ${subject.name} — Model Question Paper${setSuffix}`;
  } else if (kind === "paper") {
    const hi = /hearing\s+impaired/i.test(firstPage) ? " · Hearing Impaired" : "";
    baseTitle = `${subject.code} ${subject.name} — ${examSession} (${examLabel})${hi}`;
  } else if (materialType === "syllabus") {
    baseTitle = `${subject.code} ${subject.name} — Official Syllabus`;
  } else if (materialType === "lab_manual") {
    baseTitle = `${subject.code} ${subject.name} — Lab Manual`;
  } else {
    const materialScope = `${candidate.fileName}\n${firstPage.slice(0, 600)}`;
    const isFullHandbook = /\bhandbook\b|\btable\s+of\s+contents\b|\bcomplete\s+(?:bilingual\s+)?notes\b/i.test(materialScope);
    const moduleMatch = isFullHandbook ? null : materialScope.match(/\bmodule\s*[-–:]?\s*([1-6])\b/i);
    const label = MATERIAL_TYPE_LABELS[materialType] ?? "Study Notes";
    baseTitle = `${subject.code} ${subject.name} — ${moduleMatch ? `Module ${moduleMatch[1]} ` : ""}${label}`;
  }
  const title = withRevisionSuffix(baseTitle, revision);

  const applicableBranchCodes = (subject.applicable_branch_ids ?? [])
    .map((id) => catalog.branches.find((b) => b.id === id)?.code)
    .filter((code): code is string => Boolean(code));
  const branchText = branch
    ? `${branch.name} (${branch.code})`
    : applicableBranchCodes.length > 0
      ? `Shared across ${applicableBranchCodes.join(", ")}`
      : "Common to all branches";
  const sourceCredit =
    isOfficialSitttr && candidate.source === "sitttr_official"
      ? "Official SITTTR Kalamassery (DTE / SBTE Kerala) publication (immutable hash-verified mirror)."
      : `Source: ${sourceConfig.institution}.`;
  const description = (
    kind === "paper" || materialType === "important_questions"
      ? examType === "model"
        ? `${revisionLabel} model question paper for ${subject.name} (${subject.code}), Semester ${semester.number}, ${branchText}.`
        : `SBTE Kerala ${examLabel?.toLowerCase()} diploma examination paper (${examSession}) for ${subject.name} (${subject.code}), Semester ${semester.number}, ${branchText} (${revisionLabel}).`
      : `${MATERIAL_TYPE_LABELS[materialType] ?? "Study material"} for ${subject.name} (${subject.code}), Semester ${semester.number}, ${branchText} (${revisionLabel}).`
  )
    .concat(` ${sourceCredit}`)
    .slice(0, 4000);

  const dedupKey = buildDedupKey({
    kind,
    subjectId: subject.id,
    materialType,
    examType,
    examYear,
    examSession,
    text,
    fileName: candidate.fileName,
  });

  const minConfidence = materialType === "syllabus" || materialType === "lab_manual" ? 0.6 : 0.7;
  if (suggestion.confidence < minConfidence && titleScore < 0.99 && !(codeInPdf && hasExplicitTargetMarker)) {
    return {
      ok: false,
      code: "low_confidence",
      subjectCode: subject.code,
      message: `Classifier confidence ${suggestion.confidence.toFixed(2)} is below the ${minConfidence.toFixed(2)} auto-ingestion threshold.`,
    };
  }

  const reasons = [...evidence, ...suggestion.reasons].slice(0, 12);

  return {
    ok: true,
    resource: {
      kind,
      revision,
      officialSourceUrl: candidate.officialSourceUrl ?? null,
      materialType,
      title,
      description,
      courseId,
      branchId: subject.branch_id,
      applicableBranchIds: subject.applicable_branch_ids ?? null,
      semesterId: semester.id,
      subjectId: subject.id,
      subjectCode: subject.code,
      academicYear: kind === "paper" ? null : suggestion.academicYear,
      examSession,
      examYear,
      examType,
      pageCount: Math.max(1, pageCount),
      dedupKey,
      confidence: Math.max(
        suggestion.confidence,
        titleScore >= 0.99 || (codeInPdf && hasExplicitTargetMarker) ? 0.9 : suggestion.confidence,
      ),
      reasons,
    },
  };
}
