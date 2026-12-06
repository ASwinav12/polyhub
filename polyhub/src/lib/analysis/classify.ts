/**
 * Deterministic document classification.
 *
 * Everything here is rule-based and free: text extracted from a PDF is matched
 * against the subject catalogue, the semester is derived from the subject code
 * or from explicit mentions, and the material type is guessed from keywords.
 * Nothing is published automatically and low-confidence results are flagged.
 */

export type SubjectLite = {
  id: string;
  code: string;
  name: string;
  course_id: string;
  branch_id: string | null;
  semester_id: string;
};

export type CatalogLite = {
  courses: { id: string; name: string; slug: string }[];
  branches: { id: string; name: string; code: string; course_id: string }[];
  semesters: { id: string; number: number; course_id: string }[];
  subjects: SubjectLite[];
};

export type ExamType = "regular" | "supplementary" | "improvement" | "model";

export type ClassificationHint = {
  branchCode?: string | null;
  subjectCode?: string | null;
  materialType?: string | null;
  examType?: ExamType | null;
};

export type Suggestion = {
  courseId: string | null;
  branchId: string | null;
  semesterId: string | null;
  subjectId: string | null;
  subjectCode: string | null;
  materialType: string | null;
  examType: ExamType | null;
  academicYear: string | null;
  examSession: string | null;
  examYear: number | null;
  title: string | null;
  confidence: number; // 0..1
  uncertain: boolean;
  /** True when the matched subject code exists under several branches and none could be confirmed. */
  branchAmbiguous: boolean;
  candidateBranchIds: string[];
  reasons: string[];
};

const STOPWORDS = new Set([
  "and", "the", "for", "of", "in", "to", "a", "an", "with", "on", "basic", "introduction", "lab",
  "engineering", "technology", "management", "system", "systems", "practice", "theory", "applied",
]);

export function normalizeText(value: string) {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function stemToken(token: string) {
  // Board papers frequently print singular/plural variants of the catalog title
  // ("STRENGTH OF MATERIAL" vs "Strength of Materials"). Stemming both sides
  // identically keeps the comparison symmetric.
  if (token.length > 4 && !token.endsWith("ss") && token.endsWith("s")) return token.slice(0, -1);
  return token;
}

function tokens(value: string) {
  return normalizeText(value)
    .split(" ")
    .filter((token) => token.length > 2 && !STOPWORDS.has(token))
    .map(stemToken);
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const TYPE_RULES: { type: string; label: string; patterns: RegExp[]; weight: number }[] = [
  {
    type: "question_paper",
    label: "question paper",
    patterns: [
      /question\s*paper/i,
      /model\s*(question)?\s*paper/i,
      /previous\s*year/i,
      /\bqp\b/i,
      /answer\s*key/i,
      /exam(ination)?\s*(paper|question)/i,
    ],
    weight: 1,
  },
  {
    type: "important_questions",
    label: "important questions",
    patterns: [/important\s*questions?/i, /expected\s*questions?/i, /frequently\s*asked/i, /question\s*bank/i],
    weight: 1,
  },
  {
    type: "exam_preparation",
    label: "exam preparation",
    patterns: [/mock\s*(test|exam)/i, /revision\s*(pack|guide|material)/i, /exam\s*preparation/i, /sample\s*questions?/i],
    weight: 0.9,
  },
  {
    type: "reference_material",
    label: "reference material",
    patterns: [/lab\s*manual/i, /laboratory\s*manual/i, /text\s*book/i, /reference/i, /handbook/i, /syllabus/i],
    weight: 0.9,
  },
  {
    type: "short_notes",
    label: "short notes",
    patterns: [/short\s*notes?/i, /formula\s*(sheet|list)/i, /quick\s*revision/i, /summary/i, /cheat\s*sheet/i],
    weight: 0.8,
  },
  {
    type: "study_notes",
    label: "study notes",
    patterns: [/\bnotes?\b/i, /module\s*[1-9ivx]/i, /unit\s*[1-9ivx]/i, /lecture/i, /chapter\s*[1-9]/i],
    weight: 0.6,
  },
  {
    type: "pdf_notes",
    label: "PDF notes",
    patterns: [/\bpdf\b/i, /complete\s*notes/i],
    weight: 0.4,
  },
];

export const MONTH_NAMES = [
  "january", "february", "march", "april", "may", "june",
  "july", "august", "september", "october", "november", "december",
] as const;

const MONTH_PATTERN =
  "jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?";

export function canonicalMonth(raw: string): string | null {
  const prefix = raw.toLowerCase().slice(0, 3);
  if (prefix === "sep" && raw.toLowerCase().startsWith("sept")) return "September";
  return MONTH_NAMES.find((month) => month.startsWith(prefix))?.replace(/^./, (c) => c.toUpperCase()) ?? null;
}

export function hasBoardExamHeader(header: string) {
  return /diploma\s+examination\s+in\s+engineering/i.test(header);
}

function detectMaterialType(fileName: string, text: string, hint?: ClassificationHint) {
  const opening = text.slice(0, 700);
  // A study handbook's table of contents often lists "Model Question Paper"
  // and "Answer Key" near the end of page 1. Only trust those when no handbook
  // or notes title leads the document.
  const isHandbookHeader = /\bhandbook\b|\bdetailed\s+(?:bilingual\s+)?notes\b|\bstudy\s+notes\b|\blecture\s+notes\b/i.test(
    opening.slice(0, 300),
  );
  const isModelHeader =
    (!isHandbookHeader && /\bmodel\s*(?:question\s*)?paper\b/i.test(opening.slice(0, 300))) ||
    /\bmodel\b/i.test(fileName);
  // Board / model papers print a marks + duration / PART A rubric even when the
  // literal phrase "question paper" or "diploma examination" is absent.
  const hasExamRubric =
    !isHandbookHeader &&
    /\bmax(?:imum)?\.?\s*marks\s*[:.\-–]?\s*\d+\b/i.test(opening) &&
    (/\btime\s*[:.\-–]?\s*[\d.]+\s*(?:hours?|hrs?)\b/i.test(opening) ||
      /\bpart\s+[ab]\b/i.test(opening) ||
      /\bm(?:o)?\s?[1-6]\s?\.\s?0[1-9]\b/i.test(opening));
  if (hasBoardExamHeader(opening) || isModelHeader || hasExamRubric) {
    return { type: "question_paper", label: "question paper", score: 1.2 };
  }

  const head = `${fileName}\n${opening}`;
  const scored = TYPE_RULES.map((rule) => {
    let hits = rule.patterns.filter((pattern) => pattern.test(head)).length;
    if (isHandbookHeader && rule.type === "question_paper") hits = 0;
    return { type: rule.type, label: rule.label, score: hits > 0 ? rule.weight + Math.min(hits - 1, 2) * 0.1 : 0 };
  }).sort((a, b) => b.score - a.score);

  if (isHandbookHeader) {
    const importantHits = TYPE_RULES[1].patterns.filter((pattern) => pattern.test(opening)).length;
    if (importantHits > 0 && hint?.materialType !== "study_notes") {
      return { type: "important_questions", label: "important questions", score: 1.1 };
    }
    return { type: "study_notes", label: "study notes", score: 1 };
  }

  if (scored[0]?.score > 0) return scored[0];
  if (hint?.materialType) {
    const rule = TYPE_RULES.find((entry) => entry.type === hint.materialType);
    if (rule) return { type: rule.type, label: rule.label, score: 0.5 };
  }
  return null;
}

export function detectExamType({
  fileName,
  header,
  materialType,
  hint,
}: {
  fileName: string;
  header: string;
  materialType: string | null;
  hint?: ClassificationHint;
}): ExamType | null {
  if (materialType !== "question_paper") return null;
  const opening = header.slice(0, 900);
  if (/\bmodel\b/i.test(fileName) || /\bmodel\s*(?:question\s*)?paper\b/i.test(opening.slice(0, 400))) {
    return "model";
  }
  if (/\bimprovement\b/i.test(opening) || /\(\s*I\s*\)/.test(opening.slice(0, 200))) {
    return "improvement";
  }
  if (
    /\bsupplementary\b/i.test(opening) ||
    /\d{4}[A-Z]?\s*\(\s*S\s*\)/i.test(opening.slice(0, 250)) ||
    /\bS\d{2}\s*[-–]/.test(opening.slice(0, 120))
  ) {
    return "supplementary";
  }
  if (hasBoardExamHeader(opening) || /\bTED\s*\(\s*21\s*\)/i.test(opening.slice(0, 250))) {
    return "regular";
  }
  if (materialType === "question_paper" && hint?.examType) return hint.examType;
  return null;
}

function detectAcademicYear(text: string) {
  const match = text.match(/\b(20\d{2})\s*[-–/]\s*(\d{2}|\d{4})\b/);
  if (!match) return null;
  const start = Number(match[1]);
  const end = match[2].length === 4 ? Number(match[2]) : start + 1;
  if (end - start !== 1) return null;
  return `${start}-${String(end % 100).padStart(2, "0")}`;
}

/** Removes scheme markers ("Revision 2021", "TED (21) - 2022") so 2021 is never read as a board exam year. */
function stripSchemeYears(value: string) {
  return value
    .replace(/\brevision\s*[-–:.]?\s*20\d{2}\b/gi, " ")
    .replace(/\brev\.?\s*20\d{2}\b/gi, " ")
    .replace(/\b(?:TED|TE)\s*\(\s*\d{2}\s*\)\s*[-–:.]\s*20\d{2}\b/gi, " ");
}

/**
 * Removes scheme labels and month/year pairs before scanning for 4-digit course
 * codes: "(Revision- 2021)" and "1002(2022-Nov)" must not match subjects 2021
 * or 2022.
 */
function maskNonCourseNumbers(value: string) {
  return stripSchemeYears(value)
    .replace(new RegExp(`\\b(?:19|20)\\d{2}\\s*[-–_,/ ]\\s*(?:${MONTH_PATTERN})\\b`, "gi"), " ")
    .replace(new RegExp(`\\b(?:${MONTH_PATTERN})\\b\\s*[-–_,/ ]\\s*(?:19|20)\\d{2}\\b`, "gi"), " ")
    .replace(new RegExp(`\\b((?:19|20)\\d{2})(${MONTH_PATTERN})\\b`, "gi"), " ")
    .replace(new RegExp(`\\b(${MONTH_PATTERN})((?:19|20)\\d{2})\\b`, "gi"), " ");
}

export function extractExamSessionFromText(...sources: string[]): { month: string; year: number } | null {
  for (const rawSource of sources) {
    if (!rawSource) continue;
    const source = stripSchemeYears(rawSource);
    const patterns = [
      new RegExp(`\\b(${MONTH_PATTERN})\\b\\s*[-–_,/ ]\\s*((?:19|20)\\d{2})\\b`, "i"),
      new RegExp(`\\b((?:19|20)\\d{2})\\s*[-–_,/ ]\\s*(${MONTH_PATTERN})\\b`, "i"),
    ];
    for (let i = 0; i < patterns.length; i += 1) {
      const match = source.match(patterns[i]);
      if (!match) continue;
      const month = canonicalMonth(i === 0 ? match[1] : match[2]);
      const year = Number(i === 0 ? match[2] : match[1]);
      if (month && year >= 1990 && year <= 2100) return { month, year };
    }
  }
  return null;
}

function detectExamYear(text: string) {
  const cleaned = stripSchemeYears(text);
  const contextual = cleaned.match(
    /(?:exam(?:ination)?|session|year|held\s+in)[^\n]{0,50}?\b((?:19|20)\d{2})\b/i,
  );
  if (contextual) {
    const year = Number(contextual[1]);
    if (year !== 2021 || !/revision|scheme/i.test(cleaned)) return year;
  }
  const plain = cleaned.match(/\b((?:19|20)\d{2})\b/g);
  if (!plain) return null;
  const nonScheme = plain.map(Number).filter((year) => year !== 2021 && year !== 2015 && year !== 2026);
  return nonScheme[0] ?? Number(plain[0]);
}

function detectExamSession(text: string) {
  const fromPair = extractExamSessionFromText(text);
  if (fromPair) return `${fromPair.month} ${fromPair.year}`;
  const lower = stripSchemeYears(text).toLowerCase();
  const found = MONTH_NAMES.find((month) => new RegExp(`\\b${month}\\b`).test(lower));
  if (!found) return null;
  const label = found.charAt(0).toUpperCase() + found.slice(1);
  const year = detectExamYear(text);
  return year ? `${label} ${year}` : label;
}

function detectSemesterNumber(text: string) {
  const patterns = [
    /\b(?:semester|sem)\s*[-:.]?\s*(vi|iv|v|iii|ii|i|[1-6])\b/i,
    /\b([1-6])\s*(?:st|nd|rd|th)?\s*semester\b/i,
    /\bs\s*[-:]?\s*([1-6])\b/i,
  ];
  const roman: Record<string, number> = { i: 1, ii: 2, iii: 3, iv: 4, v: 5, vi: 6 };
  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (!match) continue;
    const raw = (match[1] ?? match[0]).toLowerCase().replace(/[^ivx0-9]/g, "");
    const value = roman[raw] ?? Number(raw);
    if (value >= 1 && value <= 6) return value;
  }
  return null;
}

function cleanFileName(fileName: string) {
  return fileName
    .replace(/\.[a-z0-9]+$/i, "")
    .replace(/[_]+/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^\s*\d{3,5}\s*[-–.]?\s*/, "")
    .trim()
    .slice(0, 120);
}

function branchMentionedInHeader(
  header: string,
  branches: CatalogLite["branches"],
  courseId: string,
): CatalogLite["branches"][number] | null {
  const lower = header.slice(0, 1200).toLowerCase();
  const courseBranches = branches.filter((b) => b.course_id === courseId);
  // Prefer full programme names before short codes ("EC" appears inside words).
  const byName = courseBranches
    .filter((b) => lower.includes(b.name.toLowerCase()))
    .sort((a, b) => b.name.length - a.name.length)[0];
  if (byName) return byName;
  const hasElectrical = /\belectrical\b/.test(lower);
  const hasElectronics = /\belectronics\b/.test(lower);
  if (hasElectrical) {
    const ee = courseBranches.find((b) => b.code === "EE" && /electrical/i.test(b.name));
    if (ee) return ee;
  }
  if (hasElectronics && !hasElectrical) {
    const ec = courseBranches.find((b) => b.code === "EC" || /^electronics/i.test(b.name));
    if (ec) return ec;
  }
  return (
    courseBranches.find(
      (b) =>
        /programme\s*(?:name)?\s*[:.-]/i.test(lower) &&
        new RegExp(`\\b${escapeRegExp(b.code.toLowerCase())}\\b`).test(lower),
    ) ?? null
  );
}

export function classifyDocument({
  text,
  fileName,
  catalog,
  courseId,
  hint,
}: {
  text: string;
  fileName: string;
  catalog: CatalogLite;
  courseId: string;
  hint?: ClassificationHint;
}): Suggestion {
  // The first pages of a document carry the title, so weigh them more.
  const opening = text.slice(0, 1500);
  const combined = `${fileName}\n${text.slice(0, 4000)}`;
  const reasons: string[] = [];

  // --- subject match: exact code, then subject name ------------------------
  const courseSubjects = catalog.subjects.filter((subject) => subject.course_id === courseId);
  const courseBranches = catalog.branches.filter((branch) => branch.course_id === courseId);
  const hintedBranch = hint?.branchCode
    ? (courseBranches.find((b) => b.code.toUpperCase() === hint.branchCode!.toUpperCase()) ?? null)
    : null;
  const headerBranch = branchMentionedInHeader(opening, catalog.branches, courseId);
  const preferredBranchId = headerBranch?.id ?? hintedBranch?.id ?? null;

  const codeMatches = new Map<string, SubjectLite[]>();
  const searchSpace = maskNonCourseNumbers(`${fileName}\n${opening}`);
  for (const subject of courseSubjects) {
    if (new RegExp(`\\b${escapeRegExp(subject.code)}\\b`, "i").test(searchSpace)) {
      const list = codeMatches.get(subject.code) ?? [];
      list.push(subject);
      codeMatches.set(subject.code, list);
    }
  }

  let subject: SubjectLite | null = null;
  let subjectScore = 0;
  let branchAmbiguous = false;
  let candidateBranchIds: string[] = [];

  const pickFromCandidates = (candidates: SubjectLite[]): SubjectLite | null => {
    if (candidates.length === 0) return null;
    const distinctBranches = [...new Set(candidates.map((s) => s.branch_id ?? "common"))];
    if (distinctBranches.length <= 1) return candidates[0];
    if (preferredBranchId) {
      const narrowed = candidates.find((s) => s.branch_id === preferredBranchId);
      if (narrowed) return narrowed;
    }
    branchAmbiguous = true;
    candidateBranchIds = candidates.map((s) => s.branch_id).filter((id): id is string => Boolean(id));
    return null;
  };

  const orderedCodes = [...codeMatches.entries()]
    .map(([code, subjects]) => ({ code, subjects, index: searchSpace.toUpperCase().indexOf(code.toUpperCase()) }))
    .sort((a, b) => {
      // A hinted subject code from a verified listing wins over incidental codes
      // (e.g. register numbers on the cover page).
      const aHint = hint?.subjectCode && a.code.toUpperCase() === hint.subjectCode.toUpperCase() ? -1 : 0;
      const bHint = hint?.subjectCode && b.code.toUpperCase() === hint.subjectCode.toUpperCase() ? -1 : 0;
      return aHint - bHint || a.index - b.index;
    });

  if (orderedCodes.length > 0) {
    const primary = orderedCodes[0];
    subject = pickFromCandidates(primary.subjects);
    if (subject) {
      subjectScore = orderedCodes.length === 1 ? 0.9 : 0.65;
      reasons.push(`Subject code ${subject.code} found in the document.`);
      if (orderedCodes.length > 1) {
        reasons.push(
          `Several subject codes found (${orderedCodes.map((c) => c.code).join(", ")}); picked ${subject.code}.`,
        );
      }
    } else if (branchAmbiguous) {
      const codes = courseBranches
        .filter((b) => candidateBranchIds.includes(b.id))
        .map((b) => b.code)
        .join(", ");
      reasons.push(`Subject ${primary.code} is shared by multiple branches (${codes}); branch could not be confirmed.`);
    }
  }

  if (!subject && !branchAmbiguous) {
    const headTokens = new Set(tokens(`${fileName} ${opening}`));
    let best: { candidates: SubjectLite[]; score: number; ratio: number } | null = null;
    const byName = new Map<string, SubjectLite[]>();
    for (const candidate of courseSubjects) {
      const key = normalizeText(candidate.name);
      const list = byName.get(key) ?? [];
      list.push(candidate);
      byName.set(key, list);
    }
    for (const candidates of byName.values()) {
      const nameTokens = tokens(candidates[0].name);
      if (nameTokens.length === 0) continue;
      const hits = nameTokens.filter((token) => headTokens.has(token)).length;
      const ratio = hits / nameTokens.length;
      if (ratio >= 0.6 && (!best || ratio > best.ratio)) best = { candidates, score: ratio, ratio };
    }
    if (best) {
      subject = pickFromCandidates(best.candidates);
      if (subject) {
        subjectScore = 0.35 + best.score * 0.35;
        reasons.push(`Subject name matched: ${subject.name}.`);
      }
    }
  }

  // --- semester -------------------------------------------------------------
  let semesterNumber = subject ? (catalog.semesters.find((s) => s.id === subject!.semester_id)?.number ?? null) : null;
  const textSemester = detectSemesterNumber(`${opening.slice(0, 800)}\n${combined.slice(0, 800)}`);
  if (!semesterNumber && textSemester) {
    semesterNumber = textSemester;
    reasons.push(`Semester ${textSemester} mentioned in the document.`);
  } else if (semesterNumber && textSemester && textSemester !== semesterNumber) {
    subjectScore *= 0.7;
    reasons.push(`The document mentions semester ${textSemester} but the subject belongs to semester ${semesterNumber}.`);
  }

  const semester = catalog.semesters.find((s) => s.course_id === courseId && s.number === semesterNumber) ?? null;

  // --- branch ---------------------------------------------------------------
  let branchId: string | null = subject ? subject.branch_id : null;
  if (!subject && headerBranch) {
    branchId = headerBranch.id;
    reasons.push(`Branch "${headerBranch.name}" mentioned in the document.`);
  }

  // --- type and dates -------------------------------------------------------
  const typeMatch = detectMaterialType(fileName, text, hint);
  if (typeMatch) reasons.push(`Looks like ${typeMatch.label}.`);

  const academicYear = detectAcademicYear(combined);
  if (academicYear) reasons.push(`Academic year ${academicYear} detected.`);

  const isPaper = typeMatch?.type === "question_paper";
  const examType = detectExamType({ fileName, header: text.slice(0, 2000), materialType: typeMatch?.type ?? null, hint });
  const sessionSource = `${opening.slice(0, 1000)}\n${fileName}`;
  const examYear = isPaper && examType !== "model" ? detectExamYear(sessionSource) : null;
  const examSession =
    isPaper && examType === "model"
      ? "Model Question Paper"
      : isPaper
        ? detectExamSession(sessionSource)
        : null;

  // --- confidence -----------------------------------------------------------
  let confidence = 0.15;
  confidence += subjectScore * 0.55;
  if (semester) confidence += 0.15;
  if (typeMatch) confidence += Math.min(typeMatch.score, 1) * 0.15;
  if (academicYear || examYear) confidence += 0.05;
  confidence = Math.max(0, Math.min(1, Number(confidence.toFixed(2))));

  if (orderedCodes.length > 1) confidence = Math.min(confidence, 0.65);
  if (branchAmbiguous || !subject) confidence = Math.min(confidence, 0.55);
  if (!subject && !branchAmbiguous) {
    reasons.push("No subject code or subject name was recognised. Please choose the subject manually.");
  }

  const title = subject
    ? `${subject.code} ${subject.name}${typeMatch ? ` — ${typeMatch.label}` : ""}`
    : cleanFileName(fileName) || null;

  return {
    courseId,
    branchId,
    semesterId: semester?.id ?? null,
    subjectId: subject?.id ?? null,
    subjectCode: subject?.code ?? null,
    materialType: typeMatch?.type ?? null,
    examType,
    academicYear,
    examSession,
    examYear,
    title,
    confidence,
    uncertain: confidence < 0.7 || orderedCodes.length > 1 || branchAmbiguous,
    branchAmbiguous,
    candidateBranchIds,
    reasons,
  };
}
