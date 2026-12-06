import { z } from "zod";
import { normalizeText, type ExamType } from "@/lib/analysis/classify";
import { DEFAULT_BATCH_LIMIT, MAX_BATCH_LIMIT, type IngestionSourceId } from "@/lib/ingestion/config";

export type IngestionMode = "auto_publish" | "review";

export const INGESTION_SETTING_KEYS = {
  enabled: "ingestion.enabled",
  mode: "ingestion.mode",
  cooldownMinutes: "ingestion.cooldown_minutes",
  batchSize: "ingestion.batch_size",
} as const;

export type IngestionSettings = {
  enabled: boolean;
  mode: IngestionMode;
  cooldownMinutes: number;
  batchSize: number;
};

export function parseIngestionSettings(rows: { key: string; value: unknown }[] | null | undefined): IngestionSettings {
  const map = new Map((rows ?? []).map((row) => [row.key, row.value]));
  const rawCooldown = Number(map.get(INGESTION_SETTING_KEYS.cooldownMinutes));
  const rawBatch = Number(map.get(INGESTION_SETTING_KEYS.batchSize));
  return {
    enabled: map.get(INGESTION_SETTING_KEYS.enabled) !== false,
    mode: map.get(INGESTION_SETTING_KEYS.mode) === "review" ? "review" : "auto_publish",
    cooldownMinutes:
      Number.isFinite(rawCooldown) && rawCooldown >= 0 ? Math.min(1440, Math.floor(rawCooldown)) : 60,
    batchSize:
      Number.isInteger(rawBatch) && rawBatch >= 1
        ? Math.min(MAX_BATCH_LIMIT, rawBatch)
        : DEFAULT_BATCH_LIMIT,
  };
}

export type ResourceKind = "paper" | "material" | "important_question";

export function resourceKindForMaterialType(materialType: string): ResourceKind {
  if (materialType === "question_paper") return "paper";
  if (materialType === "important_questions") return "important_question";
  return "material";
}

export type IngestionCandidate = {
  source: IngestionSourceId;
  sourceUrl: string;
  indexUrl: string;
  fileName: string;
  sourceLabel: string;
  hint: {
    branchCode?: string | null;
    subjectCode?: string | null;
    materialType?: string | null;
    examType?: ExamType | null;
    sessionMonth?: string | null;
    sessionYear?: number | null;
  };
  expectedSha256?: string | null;
  expectedBytes?: number | null;
};

export const ingestionCandidateSchema = z.object({
  source: z.enum(["nss_pandalam", "wptc_kayamkulam", "polypmna_notes"]),
  sourceUrl: z.string().url().max(1000),
  indexUrl: z.string().url().max(1000),
  fileName: z.string().min(1).max(240),
  sourceLabel: z.string().max(240).default(""),
  hint: z
    .object({
      branchCode: z.string().max(12).nullish(),
      subjectCode: z.string().max(16).nullish(),
      materialType: z.string().max(40).nullish(),
      examType: z.enum(["regular", "supplementary", "improvement", "model"]).nullish(),
      sessionMonth: z.string().max(20).nullish(),
      sessionYear: z.number().int().min(1990).max(2100).nullish(),
    })
    .default({}),
  expectedSha256: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .nullish(),
  expectedBytes: z.number().int().positive().nullish(),
});

export type QuarantineReason =
  | "not_pdf"
  | "too_large"
  | "empty_file"
  | "unreadable_pdf"
  | "no_extractable_text"
  | "wrong_revision"
  | "subject_mismatch"
  | "subject_not_in_catalog"
  | "branch_ambiguous"
  | "missing_exam_session"
  | "low_confidence"
  | "hash_mismatch"
  | "layout_changed"
  | "fetch_failed"
  | "upload_failed"
  | "admin_session_required";

export const INGESTIBLE_MATERIAL_TYPES = [
  "study_notes",
  "pdf_notes",
  "short_notes",
  "important_questions",
  "reference_material",
  "exam_preparation",
  "question_paper",
] as const;

export type IngestibleMaterialType = (typeof INGESTIBLE_MATERIAL_TYPES)[number];

export function isIngestibleMaterialType(value: string): value is IngestibleMaterialType {
  return (INGESTIBLE_MATERIAL_TYPES as readonly string[]).includes(value);
}

export type VerifiedResource = {
  kind: ResourceKind;
  materialType: IngestibleMaterialType;
  title: string;
  description: string;
  courseId: string;
  branchId: string | null;
  semesterId: string;
  subjectId: string;
  subjectCode: string;
  academicYear: string | null;
  examSession: string | null;
  examYear: number | null;
  examType: ExamType | null;
  pageCount: number;
  dedupKey: string;
  confidence: number;
  reasons: string[];
};

export type ItemOutcome =
  | "published"
  | "queued_review"
  | "duplicate"
  | "excluded"
  | "quarantined"
  | "failed"
  | "dry_run_publish"
  | "dry_run_duplicate"
  | "dry_run_quarantined";

export type ProcessedItemResult = {
  candidate: IngestionCandidate;
  outcome: ItemOutcome;
  fileHash: string | null;
  fileSize: number | null;
  reason: string | null;
  resource: VerifiedResource | null;
  resourceId?: string | null;
  storageBucket?: "materials" | "submissions" | null;
  storagePath?: string | null;
  textPreview?: string;
};

export const verifiedResourceSchema = z.object({
  kind: z.enum(["paper", "material", "important_question"]),
  materialType: z.enum(INGESTIBLE_MATERIAL_TYPES),
  title: z.string().min(3).max(160),
  description: z.string().max(4000),
  courseId: z.string().uuid(),
  branchId: z.string().uuid().nullable(),
  semesterId: z.string().uuid(),
  subjectId: z.string().uuid(),
  subjectCode: z.string().min(2).max(16),
  academicYear: z
    .string()
    .regex(/^\d{4}-\d{2}$/)
    .nullable(),
  examSession: z.string().min(2).max(60).nullable(),
  examYear: z.number().int().min(1990).max(2100).nullable(),
  examType: z.enum(["regular", "supplementary", "improvement", "model"]).nullable(),
  pageCount: z.number().int().min(1).max(2000),
  dedupKey: z.string().min(5).max(320),
  confidence: z.number().min(0).max(1),
  reasons: z.array(z.string().max(300)).max(20),
});

export const commitItemSchema = z.object({
  candidate: ingestionCandidateSchema,
  outcome: z.enum(["ready", "duplicate", "excluded", "quarantined", "failed"]),
  fileHash: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .nullable(),
  fileSize: z.number().int().positive().max(10 * 1024 * 1024).nullable(),
  reason: z.string().max(500).nullable(),
  resource: verifiedResourceSchema.nullable(),
  storageBucket: z.enum(["materials", "submissions"]).nullable(),
  storagePath: z.string().max(300).nullable(),
});

export type CommitItem = z.infer<typeof commitItemSchema>;

/**
 * Normalised metadata dedup key. Distinct sittings, model sets and module notes
 * stay separate; identical sittings/sets/full-subject notes from different
 * colleges collapse to one key.
 */
export function buildDedupKey(input: {
  kind: ResourceKind;
  subjectId: string;
  materialType: string;
  examType?: ExamType | null;
  examYear?: number | null;
  examSession?: string | null;
  text?: string;
  fileName?: string;
}): string {
  const scope = `${(input.fileName ?? "").slice(0, 80)}\n${(input.text ?? "").slice(0, 600)}`;
  if (input.kind === "paper") {
    if (input.examType === "model") {
      const hasSet1 = /\bset\s*[-–:]?\s*1\b/i.test(scope);
      const hasSet2 = /\bset\s*[-–:]?\s*2\b/i.test(scope);
      const variant = hasSet1 && hasSet2 ? "combined" : hasSet1 ? "set-1" : hasSet2 ? "set-2" : "standard";
      return `model|${input.subjectId}|${variant}`.slice(0, 320);
    }
    const month = normalizeText(input.examSession ?? "").replace(/\d+/g, "").trim() || "unknown";
    const special = /hearing\s+impaired/i.test(scope) ? "hi" : "standard";
    return `paper|${input.subjectId}|${input.examYear ?? 0}|${month}|${input.examType ?? "regular"}|${special}`.slice(
      0,
      320,
    );
  }
  // Full-subject handbooks list "Module 1" on page 1; do not let their TOC
  // collide with genuine single-module notes.
  const isFullHandbook = /\bhandbook\b|\btable\s+of\s+contents\b|\bcomplete\s+(?:bilingual\s+)?notes\b/i.test(scope);
  const moduleMatch = isFullHandbook ? null : scope.match(/\bmodule\s*[-–:]?\s*([1-6])\b/i);
  const moduleScope = moduleMatch ? `module-${moduleMatch[1]}` : "full";
  return `${input.kind}|${input.subjectId}|${input.materialType}|${moduleScope}`.slice(0, 320);
}

export type IngestionRunRecord = {
  id: string;
  status: "success" | "partial" | "failed" | "locked" | "dry_run";
  trigger_source: "cron" | "admin" | "external" | "cli";
  actor_id: string | null;
  started_at: string;
  finished_at: string;
  duration_ms: number | null;
  dry_run: boolean;
  source_filter: string | null;
  discovered_count: number;
  examined_count: number;
  inserted_count: number;
  queued_count: number;
  duplicate_count: number;
  quarantined_count: number;
  excluded_count: number;
  failed_count: number;
  remaining_count: number;
  error_code: string | null;
  error_message: string | null;
  details: Record<string, unknown>;
};

export type IngestionQueueItem = {
  id: string;
  ingestion_source: string;
  source_url: string;
  source_index_url: string | null;
  source_label: string | null;
  status: "discovered" | "published" | "queued_review" | "duplicate" | "excluded" | "quarantined" | "failed";
  resource_kind: string | null;
  resource_id: string | null;
  submission_id: string | null;
  subject_code: string | null;
  title: string | null;
  file_hash: string | null;
  dedup_key: string | null;
  reason: string | null;
  details: Record<string, unknown>;
  attempts: number;
  last_attempt_at: string | null;
  created_at: string;
  updated_at: string;
};

export type IngestionExclusion = {
  id: string;
  ingestion_source: string | null;
  source_url: string | null;
  file_hash: string | null;
  dedup_key: string | null;
  kind: string | null;
  title: string | null;
  reason: string | null;
  excluded_by: string | null;
  created_at: string;
};
