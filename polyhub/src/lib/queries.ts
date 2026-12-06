import { cache } from "react";
import { createServerSupabase } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/auth";
import { PAGE_SIZE, type ResourceKind } from "@/lib/constants";
import { sanitizeSearch } from "@/lib/utils";
import type { Database } from "@/lib/database.types";
import {
  SYNC_SETTING_KEYS,
  parseSyncSettings,
  type NotificationSyncExclusion,
  type NotificationSyncRun,
} from "@/lib/sbte/shared";
import {
  RESOURCE_SELECT,
  type Catalog,
  type ChatMessage,
  type DiscussionGroup,
  type DoubtAnswer,
  type DoubtQuestion,
  type ImportantQuestion,
  type Material,
  type Paper,
  type ResourceListParams,
  type UniversityNotification,
  type Video,
  type VideoAuthorRef,
} from "@/lib/types";

// ---------------------------------------------------------------------------
// Small structural view of the PostgREST filter builder. It keeps the list
// helpers independent from the SDK's overloaded generics.
// ---------------------------------------------------------------------------
type ListResult = { data: unknown; count: number | null; error: { message: string } | null };

interface ListQuery extends PromiseLike<ListResult> {
  eq(column: string, value: unknown): ListQuery;
  is(column: string, value: unknown): ListQuery;
  not(column: string, operator: string, value: unknown): ListQuery;
  or(filters: string): ListQuery;
  order(column: string, options?: { ascending?: boolean; nullsFirst?: boolean }): ListQuery;
  range(from: number, to: number): ListQuery;
}

interface CountQuery extends PromiseLike<{ count: number | null }> {
  eq(column: string, value: unknown): CountQuery;
}

const asListQuery = (builder: unknown) => builder as ListQuery;
const asCountQuery = (builder: unknown) => builder as CountQuery;

function pageRange(page = 1, size = PAGE_SIZE) {
  const safePage = Math.max(1, Math.floor(page));
  return [(safePage - 1) * size, safePage * size - 1] as const;
}

/** Courses, branches, semesters and subjects. Small, public and read on almost every page. */
export const getCatalog = cache(async (): Promise<Catalog> => {
  const supabase = await createServerSupabase();
  const [courses, branches, semesters, subjects] = await Promise.all([
    supabase.from("courses").select("id, name, slug, short_name").eq("is_active", true).order("name"),
    supabase.from("branches").select("id, name, code, slug, course_id").eq("is_active", true).order("name"),
    supabase.from("semesters").select("id, number, name, course_id").eq("is_active", true).order("number"),
    supabase
      .from("subjects")
      .select("id, code, name, course_id, branch_id, applicable_branch_ids, semester_id, revision")
      .eq("is_active", true)
      .order("code"),
  ]);
  return {
    courses: courses.data ?? [],
    branches: branches.data ?? [],
    semesters: semesters.data ?? [],
    subjects: subjects.data ?? [],
  };
});

/** The course shown by default in filters: the engineering diploma when present. */
export function defaultCourseId(catalog: Catalog) {
  return (
    catalog.courses.find((course) => course.slug === "diploma-engineering-technology")?.id ??
    catalog.courses[0]?.id ??
    ""
  );
}

// ------------------------------------------------------------- library ----
type ResourceTable = "study_materials" | "previous_year_papers" | "important_questions";

async function fetchResources(
  table: ResourceTable,
  p: ResourceListParams,
  extra?: (query: ListQuery) => ListQuery,
) {
  const supabase = await createServerSupabase();
  let query = asListQuery(supabase.from(table).select(RESOURCE_SELECT, { count: "exact" })).eq("is_published", true);

  const search = p.q ? sanitizeSearch(p.q) : "";
  if (search) query = query.or(`title.ilike.%${search}%,description.ilike.%${search}%,subject_code.ilike.%${search}%`);
  if (p.course) query = query.eq("course_id", p.course);
  if (p.branch) {
    // Include single-branch rows, unrestricted COMMON rows (both NULL), and
    // 2–4-branch shared rows only when this branch is inside applicable_branch_ids.
    query = query.or(
      `branch_id.eq.${p.branch},and(branch_id.is.null,or(applicable_branch_ids.is.null,applicable_branch_ids.cs.{${p.branch}}))`,
    );
  }
  if (p.revision) query = query.eq("revision", p.revision);
  if (p.semester) query = query.eq("semester_id", p.semester);
  if (p.subject) query = query.eq("subject_id", p.subject);
  if (extra) query = extra(query);

  if (p.sort === "downloads") {
    query = query.order("download_count", { ascending: false });
  } else if (p.sort === "title") {
    query = query.order("title", { ascending: true });
  } else if (table === "previous_year_papers") {
    query = query.order("exam_year", { ascending: false });
  }
  query = query.order("created_at", { ascending: false });

  const [from, to] = pageRange(p.page, p.pageSize);
  const { data, count, error } = await query.range(from, to);
  return { data: (data ?? []) as unknown[], total: count ?? 0, error: error?.message ?? null };
}

export async function listMaterials(p: ResourceListParams) {
  const result = await fetchResources("study_materials", p, (query) => {
    let next = query;
    if (p.type) next = next.eq("material_type", p.type);
    if (p.year) next = next.eq("academic_year", p.year);
    return next;
  });
  return { items: result.data as Material[], total: result.total, error: result.error };
}

export async function listPapers(p: ResourceListParams) {
  const result = await fetchResources("previous_year_papers", p, (query) => {
    let next = query;
    if (p.examType) next = next.eq("exam_type", p.examType);
    if (p.year && /^\d{4}$/.test(p.year)) next = next.eq("exam_year", Number(p.year));
    return next;
  });
  return { items: result.data as Paper[], total: result.total, error: result.error };
}

export async function listImportantQuestions(p: ResourceListParams) {
  const result = await fetchResources("important_questions", p, (query) => {
    let next = query;
    if (p.year) next = next.eq("academic_year", p.year);
    return next;
  });
  return { items: result.data as ImportantQuestion[], total: result.total, error: result.error };
}

export async function getResource(kind: ResourceKind, id: string) {
  const supabase = await createServerSupabase();
  const table: ResourceTable =
    kind === "paper" ? "previous_year_papers" : kind === "important_question" ? "important_questions" : "study_materials";
  const { data } = await supabase.from(table).select(RESOURCE_SELECT).eq("id", id).maybeSingle();
  return data as unknown as Material | Paper | ImportantQuestion | null;
}

export async function getRelatedResources(kind: ResourceKind, subjectId: string | null, excludeId: string) {
  if (!subjectId) return [] as (Material | Paper | ImportantQuestion)[];
  const supabase = await createServerSupabase();
  const table: ResourceTable =
    kind === "paper" ? "previous_year_papers" : kind === "important_question" ? "important_questions" : "study_materials";
  const { data } = await supabase
    .from(table)
    .select(RESOURCE_SELECT)
    .eq("is_published", true)
    .eq("subject_id", subjectId)
    .neq("id", excludeId)
    .order("created_at", { ascending: false })
    .limit(3);
  return (data ?? []) as unknown as (Material | Paper | ImportantQuestion)[];
}

// -------------------------------------------------------------- videos ----
const VIDEO_SELECT =
  "*, subject:subjects(id, code, name, revision, applicable_branch_ids), semester:semesters(id, number, name), branch:branches(id, name, code, slug)";

/**
 * Adds the submitter's display name. Anonymous visitors cannot read
 * public.profiles, so embedding profiles in the video query made every public
 * video query fail; the names come from the security-definer function
 * `get_video_authors` instead (migration 0008).
 */
async function withVideoAuthors<T extends { id: string }>(
  supabase: Awaited<ReturnType<typeof createServerSupabase>>,
  rows: T[],
): Promise<(T & { author: VideoAuthorRef | null })[]> {
  if (rows.length === 0) return [];
  const { data } = await supabase.rpc("get_video_authors", { p_ids: rows.map((row) => row.id) });
  const names = new Map((data ?? []).map((row) => [row.video_id, row.display_name]));
  return rows.map((row) => ({ ...row, author: { display_name: names.get(row.id) ?? null } }));
}

export async function listVideos(p: ResourceListParams) {
  const supabase = await createServerSupabase();
  let query = asListQuery(supabase.from("educational_videos").select(VIDEO_SELECT, { count: "exact" })).eq("status", "approved");
  const search = p.q ? sanitizeSearch(p.q) : "";
  if (search) query = query.or(`title.ilike.%${search}%,description.ilike.%${search}%`);
  if (p.course) query = query.eq("course_id", p.course);
  if (p.branch) query = query.or(`branch_id.eq.${p.branch},branch_id.is.null`);
  if (p.semester) query = query.eq("semester_id", p.semester);
  if (p.subject) query = query.eq("subject_id", p.subject);
  query = query.order("created_at", { ascending: false });
  const [from, to] = pageRange(p.page, p.pageSize);
  const { data, count, error } = await query.range(from, to);
  const items = await withVideoAuthors(supabase, (data ?? []) as unknown as Video[]);
  return { items, total: count ?? 0, error: error?.message ?? null };
}

export async function getVideo(id: string) {
  const supabase = await createServerSupabase();
  const { data } = await supabase.from("educational_videos").select(VIDEO_SELECT).eq("id", id).maybeSingle();
  if (!data) return null;
  const [video] = await withVideoAuthors(supabase, [data as unknown as Video]);
  return video;
}

// -------------------------------------------------------- notifications ----
export async function listNotifications(p: {
  q?: string;
  category?: string;
  source?: string;
  page?: number;
  pageSize?: number;
}) {
  const supabase = await createServerSupabase();
  let query = asListQuery(supabase.from("university_notifications").select("*", { count: "exact" })).eq("status", "approved");
  const search = p.q ? sanitizeSearch(p.q) : "";
  if (search) query = query.or(`title.ilike.%${search}%,body.ilike.%${search}%,reference_no.ilike.%${search}%`);
  if (p.category) query = query.eq("category", p.category);
  if (p.source === "sbte") query = query.not("external_id", "is", null);
  if (p.source === "manual") query = query.is("external_id", null);
  query = query.order("published_on", { ascending: false, nullsFirst: false }).order("created_at", { ascending: false });
  const [from, to] = pageRange(p.page, p.pageSize);
  const { data, count, error } = await query.range(from, to);
  return { items: (data ?? []) as UniversityNotification[], total: count ?? 0, error: error?.message ?? null };
}

/** Latest public sync timestamp, readable under existing approved-row RLS. */
export async function getLiveNotificationSyncSummary() {
  const supabase = await createServerSupabase();
  const { data } = await asListQuery(
    supabase.from("university_notifications").select("synced_at"),
  )
    .eq("status", "approved")
    .not("external_id", "is", null)
    .order("synced_at", { ascending: false, nullsFirst: false })
    .range(0, 0);
  const rows = (data ?? []) as { synced_at: string | null }[];
  return { lastSyncedAt: rows[0]?.synced_at ?? null };
}

export async function getNotification(id: string) {
  const supabase = await createServerSupabase();
  const { data } = await supabase.from("university_notifications").select("*").eq("id", id).maybeSingle();
  return data as UniversityNotification | null;
}

// ---------------------------------------------------------------- home ----
type CountTable =
  | "study_materials"
  | "previous_year_papers"
  | "important_questions"
  | "educational_videos"
  | "profiles"
  | "discussion_groups";

async function countOf(table: CountTable) {
  const supabase = await createServerSupabase();
  const query = asCountQuery(supabase.from(table).select("id", { count: "exact", head: true }));
  if (table === "educational_videos") return (await query.eq("status", "approved")).count ?? 0;
  if (table === "discussion_groups") return (await query.eq("is_active", true)).count ?? 0;
  if (table === "profiles") return (await query).count ?? 0;
  return (await query.eq("is_published", true)).count ?? 0;
}

export const getHomeData = cache(async () => {
  const [
    catalog,
    materials,
    papers,
    videos,
    notifications,
    materialCount,
    paperCount,
    iqCount,
    videoCount,
    studentCount,
    roomCount,
  ] = await Promise.all([
    getCatalog(),
    listMaterials({ pageSize: 6 }),
    listPapers({ pageSize: 3 }),
    listVideos({ pageSize: 3 }),
    listNotifications({ pageSize: 3 }),
    countOf("study_materials"),
    countOf("previous_year_papers"),
    countOf("important_questions"),
    countOf("educational_videos"),
    countOf("profiles"),
    countOf("discussion_groups"),
  ]);
  return {
    catalog,
    materials: materials.items,
    papers: papers.items,
    videos: videos.items,
    notifications: notifications.items,
    counts: {
      materials: materialCount,
      papers: paperCount,
      importantQuestions: iqCount,
      videos: videoCount,
      students: studentCount,
      branches: catalog.branches.length,
      subjects: catalog.subjects.length,
      rooms: roomCount,
    },
  };
});

// ----------------------------------------------------------- community ----
const GROUP_SELECT =
  "*, course:courses(id, name, slug, short_name), branch:branches(id, name, code, slug), semester:semesters(id, number, name), subject:subjects(id, code, name)";

export async function listGroups() {
  const supabase = await createServerSupabase();
  const { data } = await supabase
    .from("discussion_groups")
    .select(GROUP_SELECT)
    .eq("is_active", true)
    .order("group_type")
    .order("name");
  return (data ?? []) as unknown as DiscussionGroup[];
}

export async function getGroup(slug: string) {
  const supabase = await createServerSupabase();
  const { data } = await supabase.from("discussion_groups").select(GROUP_SELECT).eq("slug", slug).maybeSingle();
  return data as unknown as DiscussionGroup | null;
}

export async function listMessages(groupId: string, limit = 80) {
  const supabase = await createServerSupabase();
  const { data } = await supabase
    .from("chat_messages")
    .select("*, author:profiles!chat_messages_user_id_fkey(id, username, display_name)")
    .eq("group_id", groupId)
    .order("created_at", { ascending: false })
    .limit(limit);
  return ((data ?? []) as unknown as ChatMessage[]).reverse();
}

export const DOUBT_SELECT =
  "*, subject:subjects(id, code, name, revision, applicable_branch_ids), semester:semesters(id, number, name), branch:branches(id, name, code, slug), author:profiles!doubt_questions_user_id_fkey(id, username, display_name), answers:doubt_answers(count)";

type DoubtRow = Omit<DoubtQuestion, "answer_count"> & { answers: { count: number }[] | null };

function withAnswerCount(rows: DoubtRow[]): DoubtQuestion[] {
  return rows.map(({ answers, ...row }) => ({ ...row, answer_count: answers?.[0]?.count ?? 0 }));
}

export async function listDoubts(p: ResourceListParams & { filter?: string }) {
  const supabase = await createServerSupabase();
  let query = asListQuery(supabase.from("doubt_questions").select(DOUBT_SELECT, { count: "exact" })).eq("is_hidden", false);
  const search = p.q ? sanitizeSearch(p.q) : "";
  if (search) query = query.or(`title.ilike.%${search}%,body.ilike.%${search}%`);
  if (p.branch) query = query.eq("branch_id", p.branch);
  if (p.semester) query = query.eq("semester_id", p.semester);
  if (p.subject) query = query.eq("subject_id", p.subject);
  if (p.filter === "unanswered") query = query.eq("is_resolved", false);
  if (p.filter === "resolved") query = query.eq("is_resolved", true);
  query =
    p.sort === "popular"
      ? query.order("view_count", { ascending: false })
      : query.order("created_at", { ascending: false });
  const [from, to] = pageRange(p.page, p.pageSize);
  const { data, count, error } = await query.range(from, to);
  return { items: withAnswerCount((data ?? []) as unknown as DoubtRow[]), total: count ?? 0, error: error?.message ?? null };
}

export async function getDoubt(id: string) {
  const supabase = await createServerSupabase();
  const { data } = await supabase.from("doubt_questions").select(DOUBT_SELECT).eq("id", id).maybeSingle();
  if (!data) return null;
  return withAnswerCount([data as unknown as DoubtRow])[0];
}

export async function listAnswers(questionId: string) {
  const supabase = await createServerSupabase();
  const { data } = await supabase
    .from("doubt_answers")
    .select("*, author:profiles!doubt_answers_user_id_fkey(id, username, display_name)")
    .eq("question_id", questionId)
    .eq("is_hidden", false)
    .order("is_accepted", { ascending: false })
    .order("created_at", { ascending: true });
  return (data ?? []) as unknown as DoubtAnswer[];
}

// ----------------------------------------------------------- dashboard ----
const SUBMISSION_SELECT =
  "*, subject:subjects(id, code, name, revision, applicable_branch_ids), semester:semesters(id, number, name), branch:branches(id, name, code, slug), course:courses(id, name, slug, short_name), author:profiles!student_submissions_user_id_fkey(id, username, display_name)";

export { SUBMISSION_SELECT };

export async function getDashboardData() {
  const user = await getCurrentUser();
  if (!user) return null;
  const supabase = await createServerSupabase();

  const [
    submissions,
    bookmarks,
    downloads,
    doubts,
    answers,
    videos,
    notifications,
    deletionRequest,
  ] = await Promise.all([
    supabase.from("student_submissions").select(SUBMISSION_SELECT).order("created_at", { ascending: false }),
    supabase
      .from("bookmarks")
      .select(
        "id, created_at, material:study_materials(id, title, subject_code, is_published), paper:previous_year_papers(id, title, subject_code, is_published), important_question:important_questions(id, title, subject_code, is_published), video:educational_videos(id, title, youtube_video_id, status)",
      )
      .order("created_at", { ascending: false }),
    supabase
      .from("download_records")
      .select(
        "id, created_at, material:study_materials(id, title, subject_code), paper:previous_year_papers(id, title, subject_code), important_question:important_questions(id, title, subject_code)",
      )
      .order("created_at", { ascending: false })
      .limit(30),
    supabase.from("doubt_questions").select(DOUBT_SELECT).order("created_at", { ascending: false }).limit(50),
    supabase
      .from("doubt_answers")
      .select("*, author:profiles!doubt_answers_user_id_fkey(id, username, display_name), question:doubt_questions(id, title)")
      .order("created_at", { ascending: false })
      .limit(50),
    supabase.from("educational_videos").select(VIDEO_SELECT).order("created_at", { ascending: false }).limit(50),
    supabase.from("user_notifications").select("*").order("created_at", { ascending: false }).limit(50),
    supabase.from("account_deletion_requests").select("*").eq("user_id", user.id).maybeSingle(),
  ]);

  return {
    submissions: (submissions.data ?? []) as unknown as import("@/lib/types").Submission[],
    bookmarks: bookmarks.data ?? [],
    downloads: downloads.data ?? [],
    doubts: withAnswerCount((doubts.data ?? []) as unknown as DoubtRow[]),
    answers: (answers.data ?? []) as unknown as (DoubtAnswer & { question: { id: string; title: string } | null })[],
    videos: await withVideoAuthors(supabase, (videos.data ?? []) as unknown as Video[]),
    notifications: notifications.data ?? [],
    deletionRequest: deletionRequest.data ?? null,
  };
}

export type DashboardData = NonNullable<Awaited<ReturnType<typeof getDashboardData>>>;

export { VIDEO_SELECT };

// --------------------------------------------------------------- admin ----
export type AdminStats = {
  users: number;
  suspended_users: number;
  materials: number;
  papers: number;
  important_questions: number;
  submissions_pending: number;
  submissions_approved: number;
  submissions_rejected: number;
  submissions_needs_correction: number;
  videos_approved: number;
  videos_pending: number;
  notifications_published: number;
  notifications_pending: number;
  doubts: number;
  answers: number;
  chat_messages: number;
  reports_open: number;
  downloads: number;
  page_views_7d: number;
  deletion_requests_pending: number;
};

export async function getAdminOverview() {
  const supabase = await createServerSupabase();
  const [
    stats,
    storage,
    submissions,
    videos,
    notifications,
    reports,
    logs,
    users,
    pageViews,
    materials,
    papers,
    importantQuestions,
    chatMessages,
    doubts,
    answers,
    deletionRequests,
    syncRuns,
    syncExclusions,
    syncSettingRows,
  ] = await Promise.all([
    supabase.rpc("admin_dashboard_stats"),
    supabase.rpc("admin_storage_usage"),
    supabase.from("student_submissions").select(SUBMISSION_SELECT).order("created_at", { ascending: false }).limit(200),
    supabase.from("educational_videos").select(VIDEO_SELECT).order("created_at", { ascending: false }).limit(200),
    supabase.from("university_notifications").select("*").order("created_at", { ascending: false }).limit(200),
    supabase
      .from("reports")
      .select("*, reporter:profiles!reports_reporter_id_fkey(id, username, display_name)")
      .order("created_at", { ascending: false })
      .limit(200),
    supabase
      .from("moderation_logs")
      .select("*, actor:profiles!moderation_logs_actor_id_fkey(id, username, display_name)")
      .order("created_at", { ascending: false })
      .limit(150),
    supabase.from("profiles").select("*").order("created_at", { ascending: false }).limit(300),
    supabase.from("analytics_daily").select("*").order("day", { ascending: false }).limit(60),
    supabase.from("study_materials").select(RESOURCE_SELECT).order("created_at", { ascending: false }).limit(200),
    supabase.from("previous_year_papers").select(RESOURCE_SELECT).order("created_at", { ascending: false }).limit(200),
    supabase.from("important_questions").select(RESOURCE_SELECT).order("created_at", { ascending: false }).limit(200),
    supabase
      .from("chat_messages")
      .select("*, author:profiles!chat_messages_user_id_fkey(id, username, display_name), group:discussion_groups(id, name, slug)")
      .order("created_at", { ascending: false })
      .limit(120),
    supabase.from("doubt_questions").select(DOUBT_SELECT).order("created_at", { ascending: false }).limit(120),
    supabase
      .from("doubt_answers")
      .select("*, author:profiles!doubt_answers_user_id_fkey(id, username, display_name), question:doubt_questions(id, title)")
      .order("created_at", { ascending: false })
      .limit(120),
    supabase.from("account_deletion_requests").select("*").order("requested_at", { ascending: false }).limit(100),
    supabase.from("notification_sync_runs").select("*").order("started_at", { ascending: false }).limit(10),
    supabase
      .from("notification_sync_exclusions")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(50),
    supabase
      .from("app_settings")
      .select("key, value")
      .in("key", [SYNC_SETTING_KEYS.enabled, SYNC_SETTING_KEYS.mode, SYNC_SETTING_KEYS.cooldownMinutes]),
  ]);

  return {
    stats: (stats.data ?? null) as AdminStats | null,
    storage: storage.data ?? [],
    submissions: (submissions.data ?? []) as unknown as import("@/lib/types").Submission[],
    videos: await withVideoAuthors(supabase, (videos.data ?? []) as unknown as Video[]),
    notifications: (notifications.data ?? []) as UniversityNotification[],
    reports: (reports.data ?? []) as unknown as import("@/lib/types").Report[],
    logs: (logs.data ?? []) as unknown as import("@/lib/types").ModerationLog[],
    users: users.data ?? [],
    pageViews: pageViews.data ?? [],
    materials: (materials.data ?? []) as unknown as Material[],
    papers: (papers.data ?? []) as unknown as Paper[],
    importantQuestions: (importantQuestions.data ?? []) as unknown as ImportantQuestion[],
    chatMessages: (chatMessages.data ?? []) as unknown as (ChatMessage & { group: { id: string; name: string; slug: string } | null })[],
    doubts: withAnswerCount((doubts.data ?? []) as unknown as DoubtRow[]),
    answers: (answers.data ?? []) as unknown as (DoubtAnswer & { question: { id: string; title: string } | null })[],
    deletionRequests: deletionRequests.data ?? [],
    syncRuns: (syncRuns.data ?? []) as NotificationSyncRun[],
    syncExclusions: (syncExclusions.data ?? []) as NotificationSyncExclusion[],
    notificationSyncSettings: parseSyncSettings(syncSettingRows.data ?? []),
  };
}

export type AdminOverview = Awaited<ReturnType<typeof getAdminOverview>>;
