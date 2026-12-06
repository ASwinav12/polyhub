export const siteConfig = {
  name: "PolyHub",
  tagline: "Learn. Share. Connect. Prepare.",
  description:
    "A student learning and community platform for Kerala Polytechnic students: verified study materials, previous year question papers, important questions, video lessons, official notifications, discussion rooms and a moderated doubt forum.",
  region: "Kerala, India",
} as const;

export const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024;
export const ACCEPTED_MIME_TYPES = ["application/pdf"] as const;

export const MATERIAL_TYPES = [
  { value: "study_notes", label: "Study Notes", description: "Unit-wise or full subject notes" },
  { value: "pdf_notes", label: "PDF Notes", description: "Complete notes in PDF form" },
  { value: "short_notes", label: "Short Notes", description: "Quick revision and formula sheets" },
  { value: "important_questions", label: "Important Questions", description: "Expected or frequently asked questions" },
  { value: "syllabus", label: "Syllabus", description: "Official SITTTR / SBTE course curriculum & syllabus" },
  { value: "lab_manual", label: "Lab Manual", description: "Official laboratory / practical manuals" },
  { value: "reference_material", label: "Reference Materials", description: "Textbooks, manuals and other references" },
  { value: "exam_preparation", label: "Exam Preparation", description: "Mock tests, guides and revision packs" },
  { value: "question_paper", label: "Question Paper", description: "Previous year or model question papers" },
] as const;

export const MATERIAL_TYPE_LABELS: Record<string, string> = Object.fromEntries(
  MATERIAL_TYPES.map((t) => [t.value, t.label]),
);

/** Material types that belong in the Study Materials library (not the papers page). */
export const LIBRARY_TYPES = MATERIAL_TYPES.filter((t) => t.value !== "question_paper");

export const EXAM_TYPES = [
  { value: "regular", label: "Regular" },
  { value: "supplementary", label: "Supplementary" },
  { value: "improvement", label: "Improvement" },
  { value: "model", label: "Model paper" },
] as const;

export const EXAM_TYPE_LABELS: Record<string, string> = Object.fromEntries(
  EXAM_TYPES.map((t) => [t.value, t.label]),
);

export const NOTIFICATION_CATEGORIES = [
  { value: "exam_notification", label: "Examination notifications" },
  { value: "timetable", label: "Examination timetables" },
  { value: "results", label: "Results" },
  { value: "registration_deadline", label: "Registration deadlines" },
  { value: "circular", label: "Academic circulars" },
  { value: "supplementary", label: "Supplementary exams" },
  { value: "other", label: "Other announcements" },
] as const;

export const NOTIFICATION_CATEGORY_LABELS: Record<string, string> = Object.fromEntries(
  NOTIFICATION_CATEGORIES.map((c) => [c.value, c.label]),
);

export const REPORT_REASONS = [
  { value: "spam", label: "Spam or advertising" },
  { value: "harassment", label: "Harassment or abuse" },
  { value: "inappropriate", label: "Inappropriate content" },
  { value: "copyright", label: "Copyright concern" },
  { value: "misinformation", label: "Wrong or misleading information" },
  { value: "other", label: "Something else" },
] as const;

export const REPORT_REASON_LABELS: Record<string, string> = Object.fromEntries(
  REPORT_REASONS.map((r) => [r.value, r.label]),
);

export const SUBMISSION_STATUS_LABELS: Record<string, string> = {
  pending: "Pending verification",
  approved: "Approved",
  rejected: "Rejected",
  needs_correction: "Correction requested",
  reported: "Under further review",
};

export const ROLE_LABELS: Record<string, string> = {
  student: "Student",
  moderator: "Moderator",
  super_admin: "Super admin",
};

export const RESOURCE_ROUTES = {
  material: { list: "/materials", detail: "/materials", label: "Study Materials" },
  paper: { list: "/question-papers", detail: "/question-papers", label: "Question Papers" },
  important_question: {
    list: "/important-questions",
    detail: "/important-questions",
    label: "Important Questions",
  },
} as const;

export type ResourceKind = keyof typeof RESOURCE_ROUTES;

export const PAGE_SIZE = 12;

export const SORT_OPTIONS = [
  { value: "newest", label: "Newest first" },
  { value: "downloads", label: "Most downloaded" },
  { value: "title", label: "Title (A-Z)" },
] as const;

export function academicYearOptions(count = 6): string[] {
  const now = new Date();
  const start = now.getMonth() >= 5 ? now.getFullYear() : now.getFullYear() - 1;
  return Array.from({ length: count }, (_, i) => {
    const y = start - i;
    return `${y}-${String((y + 1) % 100).padStart(2, "0")}`;
  });
}

export const EXAM_SESSIONS = [
  "April",
  "November",
  "March",
  "September",
  "December",
  "Model",
] as const;
