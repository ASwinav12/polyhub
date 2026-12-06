import type { Database } from "@/lib/database.types";
import type { RevisionScheme } from "@/lib/revisions";

export type Tables<T extends keyof Database["public"]["Tables"]> =
  Database["public"]["Tables"][T]["Row"];

export type SubjectRef = Pick<Tables<"subjects">, "id" | "code" | "name"> & {
  revision?: string;
  applicable_branch_ids?: string[] | null;
};
export type SemesterRef = Pick<Tables<"semesters">, "id" | "number" | "name">;
export type BranchRef = Pick<Tables<"branches">, "id" | "name" | "code" | "slug">;
export type CourseRef = Pick<Tables<"courses">, "id" | "name" | "slug" | "short_name"> & {
  branches?: { id: string; code: string }[];
};
export type AuthorRef = Pick<Tables<"profiles">, "id" | "username" | "display_name">;
/** Videos only expose the submitter's display name (see `get_video_authors`). */
export type VideoAuthorRef = { display_name: string | null };

export const RESOURCE_SELECT =
  "*, subject:subjects(id, code, name, revision, applicable_branch_ids), semester:semesters(id, number, name), branch:branches(id, name, code, slug), course:courses(id, name, slug, short_name, branches(id, code))";

type ResourceRelations = {
  subject: SubjectRef | null;
  semester: SemesterRef | null;
  branch: BranchRef | null;
  course: CourseRef | null;
};

export type Material = Tables<"study_materials"> & ResourceRelations;
export type Paper = Tables<"previous_year_papers"> & ResourceRelations;
export type ImportantQuestion = Tables<"important_questions"> & ResourceRelations;

export type Video = Tables<"educational_videos"> & {
  subject: SubjectRef | null;
  semester: SemesterRef | null;
  branch: BranchRef | null;
  author: VideoAuthorRef | null;
};

export type UniversityNotification = Tables<"university_notifications">;

export type Submission = Tables<"student_submissions"> & {
  subject: SubjectRef | null;
  semester: SemesterRef | null;
  branch: BranchRef | null;
  course: CourseRef | null;
  author: AuthorRef | null;
};

export type ChatMessage = Tables<"chat_messages"> & { author: AuthorRef | null };

export type DoubtQuestion = Tables<"doubt_questions"> & {
  subject: SubjectRef | null;
  semester: SemesterRef | null;
  branch: BranchRef | null;
  author: AuthorRef | null;
  answer_count?: number;
};

export type DoubtAnswer = Tables<"doubt_answers"> & { author: AuthorRef | null };

export type DiscussionGroup = Tables<"discussion_groups"> & {
  course: CourseRef | null;
  branch: BranchRef | null;
  semester: SemesterRef | null;
  subject: SubjectRef | null;
};

export type UserNotification = Tables<"user_notifications">;
export type ModerationLog = Tables<"moderation_logs"> & { actor: AuthorRef | null };
export type Report = Tables<"reports"> & { reporter: AuthorRef | null };
export type AppSetting = Tables<"app_settings">;
export type DeletionRequest = Tables<"account_deletion_requests">;
export type Profile = Tables<"profiles">;
export type AppRole = Database["public"]["Enums"]["app_role"];

export interface Catalog {
  courses: CourseRef[];
  branches: (BranchRef & { course_id: string })[];
  semesters: (SemesterRef & { course_id: string })[];
  subjects: (SubjectRef & {
    course_id: string;
    branch_id: string | null;
    applicable_branch_ids: string[] | null;
    semester_id: string;
    revision: string;
  })[];
}

export type ResourceListParams = {
  q?: string;
  course?: string;
  branch?: string;
  revision?: RevisionScheme;
  semester?: string;
  subject?: string;
  type?: string;
  year?: string;
  examType?: string;
  sort?: string;
  page?: number;
  pageSize?: number;
};
