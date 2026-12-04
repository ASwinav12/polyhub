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

export type Suggestion = {
  courseId: string | null;
  branchId: string | null;
  semesterId: string | null;
  subjectId: string | null;
  subjectCode: string | null;
  materialType: string | null;
  academicYear: string | null;
  examSession: string | null;
  examYear: number | null;
  title: string | null;
  confidence: number; // 0..1
  uncertain: boolean;
  reasons: string[];
};

const STOPWORDS = new Set([
  "and", "the", "for", "of", "in", "to", "a", "an", "with", "on", "basic", "introduction", "lab",
  "engineering", "technology", "management", "system", "systems", "practice", "theory", "applied",
]);

function normalize(value: string) {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function tokens(value: string) {
  return normalize(value)
    .split(" ")
    .filter((token) => token.length > 2 && !STOPWORDS.has(token));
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

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

function detectMaterialType(text: string) {
  const scored = TYPE_RULES.map((rule) => {
    const hits = rule.patterns.filter((pattern) => pattern.test(text)).length;
    return { type: rule.type, label: rule.label, score: hits > 0 ? rule.weight + Math.min(hits - 1, 2) * 0.1 : 0 };
  }).sort((a, b) => b.score - a.score);
  return scored[0]?.score > 0 ? scored[0] : null;
}

function detectAcademicYear(text: string) {
  const match = text.match(/\b(20\d{2})\s*[-–/]\s*(\d{2}|\d{4})\b/);
  if (!match) return null;
  const start = Number(match[1]);
  const end = match[2].length === 4 ? Number(match[2]) : start + 1;
  if (end - start !== 1) return null;
  return `${start}-${String(end % 100).padStart(2, "0")}`;
}

function detectExamYear(text: string) {
  const contextual = text.match(/(?:exam(?:ination)?|session|year|held\s+in|april|november|march|september|december)[^\n]{0,40}?\b((?:19|20)\d{2})\b/i);
  if (contextual) return Number(contextual[1]);
  const plain = text.match(/\b((?:19|20)\d{2})\b/);
  return plain ? Number(plain[1]) : null;
}

function detectExamSession(text: string) {
  const lower = text.toLowerCase();
  const found = MONTHS.find((month) => new RegExp(`\\b${month}\\b`).test(lower));
  if (!found) return null;
  const label = found.charAt(0).toUpperCase() + found.slice(1);
  const year = detectExamYear(text);
  return year ? `${label} ${year}` : label;
}

function detectSemesterNumber(text: string) {
  const patterns = [
    /\b(?:semester|sem)\s*[-:.]?\s*(?:v|iv|iii|ii|i|vi|1|2|3|4|5|6)\b/i,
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

export function classifyDocument({
  text,
  fileName,
  catalog,
  courseId,
}: {
  text: string;
  fileName: string;
  catalog: CatalogLite;
  courseId: string;
}): Suggestion {
  // The first pages of a document carry the title, so weigh them more.
  const head = text.slice(0, 4000);
  const combined = `${fileName}\n${head}`;
  const reasons: string[] = [];

  // --- subject match: exact code, then subject name ------------------------
  const courseSubjects = catalog.subjects.filter((subject) => subject.course_id === courseId);
  const codeMatches = new Map<string, SubjectLite>();
  for (const subject of courseSubjects) {
    if (new RegExp(`\\b${subject.code}\\b`).test(combined)) codeMatches.set(subject.code, subject);
  }

  let subject: SubjectLite | null = null;
  let subjectScore = 0;

  if (codeMatches.size === 1) {
    subject = [...codeMatches.values()][0];
    subjectScore = 0.9;
    reasons.push(`Subject code ${subject.code} found in the document.`);
  } else if (codeMatches.size > 1) {
    // Prefer the code that appears first in the file name or the document head.
    const ordered = [...codeMatches.values()].sort((a, b) => combined.indexOf(a.code) - combined.indexOf(b.code));
    subject = ordered[0];
    subjectScore = 0.6;
    reasons.push(`Several subject codes found (${ordered.map((s) => s.code).join(", ")}); picked the first one.`);
  }

  if (!subject) {
    const headTokens = new Set(tokens(combined));
    let best: { subject: SubjectLite; score: number } | null = null;
    for (const candidate of courseSubjects) {
      const nameTokens = tokens(candidate.name);
      if (nameTokens.length === 0) continue;
      const hits = nameTokens.filter((token) => headTokens.has(token)).length;
      const ratio = hits / nameTokens.length;
      if (ratio >= 0.6 && (!best || ratio > best.score)) best = { subject: candidate, score: ratio };
    }
    if (best) {
      subject = best.subject;
      subjectScore = 0.35 + best.score * 0.35;
      reasons.push(`Subject name matched: ${subject.name}.`);
    }
  }

  // --- semester -------------------------------------------------------------
  let semesterNumber = subject ? catalog.semesters.find((s) => s.id === subject!.semester_id)?.number ?? null : null;
  const textSemester = detectSemesterNumber(combined);
  if (!semesterNumber && textSemester) {
    semesterNumber = textSemester;
    reasons.push(`Semester ${textSemester} mentioned in the document.`);
  } else if (semesterNumber && textSemester && textSemester !== semesterNumber) {
    subjectScore *= 0.7;
    reasons.push(`The document mentions semester ${textSemester} but the subject belongs to semester ${semesterNumber}.`);
  }

  const semester =
    catalog.semesters.find((s) => s.course_id === courseId && s.number === semesterNumber) ?? null;

  // --- branch ---------------------------------------------------------------
  let branchId: string | null = subject?.branch_id ?? null;
  if (!branchId) {
    const lower = combined.toLowerCase();
    const branch = catalog.branches.find(
      (b) =>
        b.course_id === courseId &&
        (lower.includes(b.name.toLowerCase()) || new RegExp(`\\b${b.code.toLowerCase()}\\b`).test(lower)),
    );
    if (branch) {
      branchId = branch.id;
      reasons.push(`Branch "${branch.name}" mentioned in the document.`);
    }
  }

  // --- type and dates -------------------------------------------------------
  const typeMatch = detectMaterialType(combined);
  if (typeMatch) reasons.push(`Looks like ${typeMatch.label}.`);

  const academicYear = detectAcademicYear(combined);
  if (academicYear) reasons.push(`Academic year ${academicYear} detected.`);

  const examYear = typeMatch?.type === "question_paper" ? detectExamYear(combined) : null;
  const examSession = typeMatch?.type === "question_paper" ? detectExamSession(combined) : null;

  // --- confidence -----------------------------------------------------------
  let confidence = 0.15;
  confidence += subjectScore * 0.55;
  if (semester) confidence += 0.15;
  if (typeMatch) confidence += Math.min(typeMatch.score, 1) * 0.15;
  if (academicYear || examYear) confidence += 0.05;
  confidence = Math.max(0, Math.min(1, Number(confidence.toFixed(2))));

  if (codeMatches.size > 1) confidence = Math.min(confidence, 0.6);
  if (!subject) reasons.push("No subject code or subject name was recognised. Please choose the subject manually.");

  const title = subject ? `${subject.code} ${subject.name}${typeMatch ? ` — ${typeMatch.label}` : ""}` : cleanFileName(fileName) || null;

  return {
    courseId,
    branchId,
    semesterId: semester?.id ?? null,
    subjectId: subject?.id ?? null,
    subjectCode: subject?.code ?? null,
    materialType: typeMatch?.type ?? null,
    academicYear,
    examSession,
    examYear,
    title,
    confidence,
    uncertain: confidence < 0.7 || codeMatches.size > 1,
    reasons,
  };
}
