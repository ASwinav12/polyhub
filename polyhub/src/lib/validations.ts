import { z } from "zod";
import { MATERIAL_TYPES, NOTIFICATION_CATEGORIES, REPORT_REASONS, EXAM_TYPES } from "@/lib/constants";

const materialTypeValues = MATERIAL_TYPES.map((t) => t.value) as [string, ...string[]];
const notificationCategoryValues = NOTIFICATION_CATEGORIES.map((c) => c.value) as [string, ...string[]];
const reportReasonValues = REPORT_REASONS.map((r) => r.value) as [string, ...string[]];
const examTypeValues = EXAM_TYPES.map((t) => t.value) as [string, ...string[]];

export const usernameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9_]{3,24}$/, "Use 3-24 lowercase letters, numbers or underscores");

/** Supabase hashes the password with bcrypt, which ignores bytes past 72. */
export const passwordSchema = z
  .string()
  .min(8, "Use at least 8 characters")
  .max(72, "Use at most 72 characters");

export const resetPasswordSchema = z
  .object({
    password: passwordSchema,
    confirm: z.string(),
  })
  .refine((data) => data.password === data.confirm, {
    message: "The passwords do not match.",
    path: ["confirm"],
  });

export const registerSchema = z.object({
  username: usernameSchema,
  displayName: z.string().trim().min(2, "Enter your name").max(60),
  email: z.email("Enter a valid email address"),
  password: passwordSchema,
  courseId: z.string().uuid().optional().or(z.literal("")),
  branchId: z.string().uuid().optional().or(z.literal("")),
  semester: z.string().optional(),
});

export const loginSchema = z.object({
  email: z.email("Enter a valid email address"),
  password: z.string().min(1, "Enter your password"),
});

export const profileSchema = z.object({
  displayName: z.string().trim().min(2, "Enter your name").max(60),
  courseId: z.string().uuid().optional().or(z.literal("")),
  branchId: z.string().uuid().optional().or(z.literal("")),
  semester: z.string().optional(),
  showOnline: z.boolean(),
});

const uuidOptional = z.string().uuid().optional().or(z.literal(""));

export const submissionSchema = z
  .object({
    id: z.string().uuid(),
    title: z.string().trim().min(3, "Title must be at least 3 characters").max(160),
    description: z.string().trim().max(4000).optional().or(z.literal("")),
    materialType: z.enum(materialTypeValues),
    courseId: z.string().uuid("Choose a course"),
    branchId: uuidOptional,
    semesterId: z.string().uuid("Choose a semester"),
    subjectId: uuidOptional,
    subjectCodeText: z.string().trim().max(20).optional().or(z.literal("")),
    academicYear: z
      .string()
      .regex(/^\d{4}-\d{2}$/, "Use the format 2024-25")
      .optional()
      .or(z.literal("")),
    examSession: z.string().trim().max(60).optional().or(z.literal("")),
    textContent: z.string().trim().max(20000).optional().or(z.literal("")),
    showContributor: z.boolean(),
    fileHash: z.string().regex(/^[a-f0-9]{64}$/).optional().or(z.literal("")),
    pageCount: z.number().int().positive().optional(),
    analysis: z.record(z.string(), z.unknown()).optional(),
    extractedText: z.string().max(40000).optional(),
    fileName: z.string().max(200).optional(),
    fileSize: z.number().int().positive().max(10 * 1024 * 1024).optional(),
    hasFile: z.boolean(),
  })
  .refine((data) => data.hasFile || (data.textContent && data.textContent.length >= 10), {
    message: "Upload a PDF or write the questions (at least 10 characters)",
    path: ["textContent"],
  });

export const videoSchema = z.object({
  url: z.string().trim().url("Enter a valid YouTube link"),
  title: z.string().trim().min(3, "Title must be at least 3 characters").max(160),
  description: z.string().trim().max(4000).optional().or(z.literal("")),
  courseId: z.string().uuid("Choose a course"),
  branchId: uuidOptional,
  semesterId: z.string().uuid("Choose a semester"),
  subjectId: uuidOptional,
});

export const notificationSchema = z.object({
  title: z.string().trim().min(5, "Title must be at least 5 characters").max(240),
  body: z.string().trim().max(20000).optional().or(z.literal("")),
  category: z.enum(notificationCategoryValues),
  sourceUrl: z.string().trim().url("Enter the original source link (https://...)"),
  sourceName: z.string().trim().min(2).max(120),
  publishedOn: z.string().optional().or(z.literal("")),
});

export const doubtSchema = z.object({
  title: z.string().trim().min(8, "Title must be at least 8 characters").max(200),
  body: z.string().trim().min(15, "Describe your doubt in at least 15 characters").max(8000),
  courseId: uuidOptional,
  branchId: uuidOptional,
  semesterId: uuidOptional,
  subjectId: uuidOptional,
});

export const answerSchema = z.object({
  body: z.string().trim().min(2, "Write your answer").max(8000),
});

export const reportSchema = z.object({
  targetType: z.string().min(2),
  targetId: z.string().uuid(),
  reason: z.enum(reportReasonValues),
  details: z.string().trim().max(2000).optional().or(z.literal("")),
});

export const adminOverridesSchema = z.object({
  title: z.string().trim().min(3).max(160).optional(),
  description: z.string().max(4000).optional(),
  materialType: z.enum(materialTypeValues).optional(),
  courseId: z.string().uuid().optional(),
  branchId: z.string().uuid().nullable().optional(),
  semesterId: z.string().uuid().optional(),
  subjectId: z.string().uuid().nullable().optional(),
  subjectCode: z.string().max(20).optional(),
  academicYear: z.string().optional(),
  examSession: z.string().max(60).optional(),
  examYear: z.string().optional(),
  examType: z.enum(examTypeValues).optional(),
  adminNote: z.string().max(2000).optional(),
});

/** Extracts a YouTube video id from the common URL forms. */
export function parseYouTubeId(input: string): string | null {
  try {
    const url = new URL(input.trim());
    const host = url.hostname.replace(/^www\./, "");
    if (host === "youtu.be") {
      const id = url.pathname.slice(1).split("/")[0];
      return /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
    }
    if (host === "youtube.com" || host === "m.youtube.com" || host === "youtube-nocookie.com") {
      const v = url.searchParams.get("v");
      if (v && /^[A-Za-z0-9_-]{11}$/.test(v)) return v;
      const parts = url.pathname.split("/").filter(Boolean);
      if (["embed", "shorts", "live", "v"].includes(parts[0]) && /^[A-Za-z0-9_-]{11}$/.test(parts[1] ?? "")) {
        return parts[1];
      }
    }
    return null;
  } catch {
    return null;
  }
}
