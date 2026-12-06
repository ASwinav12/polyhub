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
  isIngestibleMaterialType,
  resourceKindForMaterialType,
  type IngestionCandidate,
  type QuarantineReason,
  type VerifiedResource,
} from "@/lib/ingestion/shared";

const LOCAL_STOPWORDS = new Set([
  "and", "the", "for", "of", "in", "to", "a", "an", "with", "on", "basic", "introduction",
]);

function titleTokens(value: string): string[] {
  return normalizeText(value)
    .split(" ")
    .filter((token) => token.length > 1 && !LOCAL_STOPWORDS.has(token))
    .map((token) => (token.length > 4 && !token.endsWith("ss") && token.endsWith("s") ? token.slice(0, -1) : token));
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

const LEGACY_SCHEME_PATTERN =
  /\bTED\s*\(\s*15\s*\)|\bTE\s*\(\s*15\s*\)|\brevision\s*[-–:.]?\s*2015\b|\brev\.?\s*2015\b|\bscheme\s*[-–:.]?\s*2015\b/i;
const NEXT_SCHEME_PATTERN = /\brevision\s*[-–:.]?\s*2026\b|\brev\.?\s*2026\b|\bscheme\s*[-–:.]?\s*2026\b/i;
const EXPLICIT_REV21_PATTERN = /\bTED\s*\(\s*21\s*\)|\brevision\s*[-–:.]?\s*2021\b|\brev(?:ision)?\.?\s*2021\b/i;
const MARKS_75_PATTERN = /\bmax(?:imum)?\.?\s*marks\s*[:.\-–]?\s*75\b/i;
const OBE_PATTERN = /\bM\s?[1-6]\s?\.\s?0[1-9]\b|\bMO\s?[1-6]\s?\.\s?0[1-9]\b|\bmodule\s+outcome\b/i;

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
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
  const trimmed = text.trim();
  if (trimmed.length < 60) {
    return {
      ok: false,
      code: "no_extractable_text",
      message: "PDF has little or no extractable text (likely scanned images); held for manual review instead of guessing from the filename.",
    };
  }

  const opening = text.slice(0, 2500);
  const firstPage = text.slice(0, 1200);
  if (LEGACY_SCHEME_PATTERN.test(opening)) {
    return { ok: false, code: "wrong_revision", message: "Document carries a Revision 2015 / TED (15) marker." };
  }
  if (NEXT_SCHEME_PATTERN.test(opening)) {
    return { ok: false, code: "wrong_revision", message: "Document carries a Revision 2026 marker." };
  }

  const suggestion = classifyDocument({
    text,
    fileName: candidate.fileName,
    catalog,
    courseId,
    hint: candidate.hint,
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
      message: `Course code is shared across branches (${codes}) and the PDF/source path did not identify one programme.`,
    };
  }

  if (!suggestion.subjectId || !suggestion.semesterId) {
    return {
      ok: false,
      code: "subject_not_in_catalog",
      subjectCode: candidate.hint.subjectCode ?? null,
      title: suggestion.title,
      message: "Could not match an active Revision 2021 subject in the PolyHub catalog.",
    };
  }

  const courseSubjects = catalog.subjects.filter((s) => s.course_id === courseId);
  const subject = courseSubjects.find((s) => s.id === suggestion.subjectId)!;
  const pdfOnlyTokens = new Set(titleTokens(firstPage));
  const titleScore = similarity(subject.name, pdfOnlyTokens);
  const hintedCode = candidate.hint.subjectCode?.toUpperCase() ?? null;
  const codeInPdf = new RegExp(`\\b${escapeRegExp(subject.code)}\\b`, "i").test(
    firstPage.replace(/\brevision\s*[-–:.]?\s*2021\b/gi, " "),
  );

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

  // A code in the PDF header is not enough on its own when the printed title
  // clearly belongs to another curriculum (e.g. 1001 Rev 2026 English for
  // Technical Communication vs Rev 2021 Communication Skills in English).
  const looksLikeRev26English =
    subject.code === "1001" &&
    /english\s+for\s+technical\s+communication/i.test(firstPage) &&
    !/\bcommunication\s+skills\b/i.test(firstPage);
  if (looksLikeRev26English) {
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

  const rawMaterialType =
    candidate.source === "polypmna_notes" && suggestion.materialType === "question_paper"
      ? // Notes handbooks contain a sample model paper section; source + header decide.
        "study_notes"
      : (suggestion.materialType ?? candidate.hint.materialType ?? "study_notes");
  if (!isIngestibleMaterialType(rawMaterialType)) {
    return {
      ok: false,
      code: "low_confidence",
      subjectCode: subject.code,
      message: `Unrecognised material type "${rawMaterialType}".`,
    };
  }
  const materialType = rawMaterialType;
  const kind = resourceKindForMaterialType(materialType);
  const explicitRev21 = EXPLICIT_REV21_PATTERN.test(opening);
  const obePaper = MARKS_75_PATTERN.test(firstPage) && OBE_PATTERN.test(text.slice(0, 6000));
  const evidence: string[] = [];

  let examType: ExamType | null = null;
  let examSession: string | null = null;
  let examYear: number | null = null;

  if (kind === "paper") {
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
      // previous_year_papers.exam_year is NOT NULL; 2021 denotes the Revision
      // 2021 curriculum model paper (no board sitting took place).
      examYear = 2021;
    } else {
      const fromHeader = extractExamSessionFromText(firstPage);
      const headerYears = [...firstPage.matchAll(/\b((?:19|20)\d{2})\b/g)]
        .map((m) => Number(m[1]))
        .filter((y) => ![2015, 2021, 2026].includes(y) || fromHeader?.year === y);
      if (fromHeader) {
        examSession = `${fromHeader.month} ${fromHeader.year}`;
        examYear = fromHeader.year;
      } else if (candidate.hint.sessionMonth && candidate.hint.sessionYear) {
        const conflicts = headerYears.some((y) => y !== candidate.hint.sessionYear);
        if (!conflicts && (hasBoardExamHeader(firstPage) || explicitRev21)) {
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
          message: "Board examination month and year could not be confirmed from the PDF header or source listing.",
        };
      }
      const monthIndex = MONTH_NAMES.indexOf(examSession.split(" ")[0].toLowerCase() as (typeof MONTH_NAMES)[number]);
      if (examYear < 2021 || (examYear === 2021 && monthIndex >= 0 && monthIndex < 10)) {
        return {
          ok: false,
          code: "wrong_revision",
          subjectCode: subject.code,
          message: `Sitting ${examSession} predates the first Revision 2021 board exam (November 2021).`,
        };
      }
    }

    if (explicitRev21) evidence.push("Explicit TED (21) / Revision 2021 header.");
    if (obePaper) evidence.push("Revision 2021 OBE pattern (75 marks with module outcomes).");
    if (!explicitRev21 && !obePaper) {
      return {
        ok: false,
        code: "wrong_revision",
        subjectCode: subject.code,
        message: "No positive Revision 2021 evidence (TED (21)/Revision 2021 header or 75-mark module-outcome layout).",
      };
    }
    if (titleScore < 0.6 && !explicitRev21 && !codeInPdf) {
      return {
        ok: false,
        code: "subject_mismatch",
        subjectCode: subject.code,
        message: `Subject title "${subject.name}" was not confirmed on the paper header.`,
      };
    }
  } else {
    // Study notes / important questions / reference PDFs.
    if (titleScore < 0.85 && !explicitRev21) {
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
      explicitRev21;
    if (!courseLabelled) {
      return {
        ok: false,
        code: "low_confidence",
        subjectCode: subject.code,
        message: "Study material did not state its course code or Revision 2021 scheme on page 1.",
      };
    }
    if (explicitRev21) evidence.push("Explicit Revision 2021 marker.");
    if (codeInPdf) evidence.push(`Course code ${subject.code} and title confirmed on page 1.`);
  }

  if (hintedCode && hintedCode !== subject.code.toUpperCase()) {
    const maskedFirstPage = firstPage.replace(/\brevision\s*[-–:.]?\s*2021\b/gi, " ");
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

  let title: string;
  if (kind === "paper" && examType === "model") {
    const scope = `${candidate.fileName}\n${firstPage.slice(0, 500)}`;
    const hasSet1 = /\bset\s*[-–:]?\s*1\b/i.test(scope);
    const hasSet2 = /\bset\s*[-–:]?\s*2\b/i.test(`${candidate.fileName}\n${text.slice(0, 12000)}`);
    const setSuffix = hasSet1 && hasSet2 ? " (Sets 1 & 2)" : hasSet1 ? " (Set 1)" : hasSet2 ? " (Set 2)" : "";
    title = `${subject.code} ${subject.name} — Model Question Paper${setSuffix}`;
  } else if (kind === "paper") {
    const hi = /hearing\s+impaired/i.test(firstPage) ? " · Hearing Impaired" : "";
    title = `${subject.code} ${subject.name} — ${examSession} (${examLabel})${hi}`;
  } else {
    const materialScope = `${candidate.fileName}\n${firstPage.slice(0, 600)}`;
    const isFullHandbook = /\bhandbook\b|\btable\s+of\s+contents\b|\bcomplete\s+(?:bilingual\s+)?notes\b/i.test(materialScope);
    const moduleMatch = isFullHandbook ? null : materialScope.match(/\bmodule\s*[-–:]?\s*([1-6])\b/i);
    const label = MATERIAL_TYPE_LABELS[materialType] ?? "Study Notes";
    title = `${subject.code} ${subject.name} — ${moduleMatch ? `Module ${moduleMatch[1]} ` : ""}${label}`;
  }
  title = title.replace(/\s+/g, " ").trim().slice(0, 160);

  const branchText = branch ? `${branch.name} (${branch.code})` : "Common to all branches";
  const description = (
    kind === "paper"
      ? examType === "model"
        ? `Revision 2021 model question paper for ${subject.name} (${subject.code}), Semester ${semester.number}, ${branchText}.`
        : `SBTE Kerala ${examLabel?.toLowerCase()} diploma examination paper (${examSession}) for ${subject.name} (${subject.code}), Semester ${semester.number}, ${branchText} (Revision 2021).`
      : `${MATERIAL_TYPE_LABELS[materialType] ?? "Study material"} for ${subject.name} (${subject.code}), Semester ${semester.number}, ${branchText} (Revision 2021).`
  )
    .concat(` Source: ${sourceConfig.institution}.`)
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

  if (suggestion.confidence < 0.7 && titleScore < 0.99) {
    return {
      ok: false,
      code: "low_confidence",
      subjectCode: subject.code,
      message: `Classifier confidence ${suggestion.confidence} is below the 0.70 auto-ingestion threshold.`,
    };
  }

  const reasons = [...evidence, ...suggestion.reasons].slice(0, 12);

  return {
    ok: true,
    resource: {
      kind,
      materialType,
      title,
      description,
      courseId,
      branchId: subject.branch_id,
      semesterId: semester.id,
      subjectId: subject.id,
      subjectCode: subject.code,
      academicYear: kind === "paper" ? null : suggestion.academicYear,
      examSession,
      examYear,
      examType,
      pageCount: Math.max(1, pageCount),
      dedupKey,
      confidence: Math.max(suggestion.confidence, titleScore >= 0.99 ? 0.9 : suggestion.confidence),
      reasons,
    },
  };
}
