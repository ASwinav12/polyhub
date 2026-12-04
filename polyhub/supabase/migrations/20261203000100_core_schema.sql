-- ============================================================================
-- PolyHub 0001: core schema (tables, indexes, triggers)
-- ============================================================================

create extension if not exists pg_trgm with schema extensions;

-- ---------------------------------------------------------------- enums ----
create type public.app_role as enum ('student', 'moderator', 'super_admin');

create type public.material_type as enum (
  'study_notes', 'pdf_notes', 'short_notes', 'important_questions',
  'reference_material', 'exam_preparation', 'question_paper'
);

create type public.submission_status as enum (
  'pending', 'approved', 'rejected', 'needs_correction', 'reported'
);

create type public.content_status as enum ('pending', 'approved', 'rejected');

create type public.notification_category as enum (
  'exam_notification', 'timetable', 'results', 'registration_deadline',
  'circular', 'supplementary', 'other'
);

create type public.group_type as enum ('general', 'semester', 'subject');

create type public.report_reason as enum (
  'spam', 'harassment', 'inappropriate', 'copyright', 'misinformation', 'other'
);

create type public.report_status as enum ('open', 'in_review', 'resolved', 'dismissed');

create type public.report_target as enum (
  'chat_message', 'doubt_question', 'doubt_answer', 'material', 'paper',
  'important_question', 'video', 'notification', 'user'
);

-- ------------------------------------------------------------- helpers ----
create or replace function public.try_uuid(p text)
returns uuid
language plpgsql immutable set search_path = ''
as $$
begin
  if p is null or btrim(p) = '' then return null; end if;
  return btrim(p)::uuid;
exception when invalid_text_representation then
  return null;
end;
$$;

create or replace function public.try_smallint(p text)
returns smallint
language plpgsql immutable set search_path = ''
as $$
begin
  if p is null or btrim(p) = '' then return null; end if;
  return btrim(p)::smallint;
exception when invalid_text_representation or numeric_value_out_of_range then
  return null;
end;
$$;

create or replace function public.tg_set_updated_at()
returns trigger
language plpgsql set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- ------------------------------------------------- academic structure ----
create table public.institutions (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 2 and 160),
  slug text not null unique check (slug ~ '^[a-z0-9-]{2,80}$'),
  description text,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.courses (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references public.institutions(id) on delete cascade,
  name text not null check (char_length(name) between 2 and 160),
  slug text not null check (slug ~ '^[a-z0-9-]{2,80}$'),
  short_name text,
  description text,
  duration_years smallint not null default 3 check (duration_years between 1 and 6),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  constraint courses_institution_slug_key unique (institution_id, slug)
);

create table public.branches (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.courses(id) on delete cascade,
  name text not null check (char_length(name) between 2 and 160),
  slug text not null check (slug ~ '^[a-z0-9-]{2,80}$'),
  code text not null check (code ~ '^[A-Z0-9]{1,8}$'),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  constraint branches_course_slug_key unique (course_id, slug),
  constraint branches_course_code_key unique (course_id, code)
);

create table public.semesters (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.courses(id) on delete cascade,
  number smallint not null check (number between 1 and 12),
  name text not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  constraint semesters_course_number_key unique (course_id, number)
);

-- branch_id is NULL for subjects common to every branch of the course.
create table public.subjects (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.courses(id) on delete cascade,
  branch_id uuid references public.branches(id) on delete cascade,
  semester_id uuid not null references public.semesters(id) on delete cascade,
  code text not null check (code ~ '^[A-Za-z0-9-]{2,20}$'),
  name text not null check (char_length(name) between 2 and 160),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  constraint subjects_unique_code unique nulls not distinct (course_id, branch_id, semester_id, code)
);

create index subjects_semester_idx on public.subjects (semester_id);
create index subjects_branch_idx on public.subjects (branch_id);
create index subjects_name_trgm_idx on public.subjects using gin (name extensions.gin_trgm_ops);
create index subjects_code_idx on public.subjects (code);

-- ------------------------------------------------------ users & roles ----
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  username text not null check (username ~ '^[a-z0-9_]{3,24}$'),
  display_name text not null check (char_length(display_name) between 1 and 60),
  avatar_url text,
  course_id uuid references public.courses(id) on delete set null,
  branch_id uuid references public.branches(id) on delete set null,
  semester smallint check (semester between 1 and 12),
  show_online boolean not null default false,
  is_suspended boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index profiles_username_lower_idx on public.profiles (lower(username));
create index profiles_branch_idx on public.profiles (branch_id);

create table public.user_roles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  role public.app_role not null default 'student',
  assigned_by uuid references auth.users(id) on delete set null,
  assigned_at timestamptz not null default now()
);

-- Role helpers are SECURITY DEFINER so that policies on other tables can call
-- them without recursing through user_roles' own RLS.
create or replace function public.current_app_role()
returns public.app_role
language sql stable security definer set search_path = ''
as $$
  select coalesce(
    (select r.role from public.user_roles r where r.user_id = auth.uid()),
    'student'::public.app_role
  );
$$;

create or replace function public.is_admin()
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.user_roles r
    where r.user_id = auth.uid() and r.role in ('moderator', 'super_admin')
  );
$$;

create or replace function public.is_super_admin()
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.user_roles r
    where r.user_id = auth.uid() and r.role = 'super_admin'
  );
$$;

create or replace function public.is_active_user()
returns boolean
language sql stable security definer set search_path = ''
as $$
  select auth.uid() is not null and not exists (
    select 1 from public.profiles p where p.id = auth.uid() and p.is_suspended
  );
$$;

create or replace function public.handle_new_user()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_username text;
  v_display text;
  v_course uuid;
  v_branch uuid;
  v_semester smallint;
begin
  v_username := lower(btrim(coalesce(new.raw_user_meta_data->>'username', '')));
  if v_username = '' then
    -- No username supplied: derive a stable-looking handle from the email local part.
    v_username := lower(regexp_replace(split_part(coalesce(new.email, ''), '@', 1), '[^a-z0-9_]', '_', 'g'));
    v_username := left(v_username, 20);
    if v_username !~ '^[a-z0-9_]{3,24}$' then
      v_username := 'student_' || substr(md5(random()::text || new.id::text), 1, 6);
    end if;
    if exists (select 1 from public.profiles p where p.username = v_username) then
      v_username := left(v_username, 17) || '_' || substr(md5(random()::text), 1, 5);
    end if;
  elsif v_username !~ '^[a-z0-9_]{3,24}$' then
    raise exception 'invalid_username';
  elsif exists (select 1 from public.profiles p where p.username = v_username) then
    raise exception 'username_taken';
  end if;

  v_display := left(btrim(coalesce(new.raw_user_meta_data->>'display_name', '')), 60);
  if v_display = '' then
    v_display := v_username;
  end if;

  v_course := public.try_uuid(new.raw_user_meta_data->>'course_id');
  v_branch := public.try_uuid(new.raw_user_meta_data->>'branch_id');
  v_semester := public.try_smallint(new.raw_user_meta_data->>'semester');
  if v_semester is not null and (v_semester < 1 or v_semester > 12) then
    v_semester := null;
  end if;

  insert into public.profiles (id, username, display_name, course_id, branch_id, semester)
  values (new.id, v_username, v_display, v_course, v_branch, v_semester);

  insert into public.user_roles (user_id, role) values (new.id, 'student');
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- When an auth user is deleted, published resources stay but lose attribution.
create or replace function public.handle_user_delete()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  update public.study_materials set contributor_name = null where contributor_id = old.id;
  update public.previous_year_papers set contributor_name = null where contributor_id = old.id;
  update public.important_questions set contributor_name = null where contributor_id = old.id;
  insert into public.moderation_logs (actor_id, action, target_type, target_id)
  values (null, 'auth_user_deleted', 'user', old.id);
  return old;
end;
$$;

create trigger on_auth_user_deleted
  before delete on auth.users
  for each row execute function public.handle_user_delete();

create or replace function public.tg_profile_before_update()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.id <> old.id then
    raise exception 'forbidden';
  end if;
  if new.username is distinct from old.username then
    raise exception 'username_change_not_supported';
  end if;
  if new.is_suspended is distinct from old.is_suspended and not public.is_admin() then
    raise exception 'forbidden';
  end if;
  return new;
end;
$$;

create trigger profiles_before_update
  before update on public.profiles
  for each row execute function public.tg_profile_before_update();

create trigger profiles_set_updated_at
  before update on public.profiles
  for each row execute function public.tg_set_updated_at();

-- ------------------------------------------------------------- content ----
-- Student submissions stay private until an administrator approves them.
-- Files live in the private "submissions" storage bucket at
--   <user_id>/<submission_id>.pdf
create table public.student_submissions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  status public.submission_status not null default 'pending',
  title text not null check (char_length(title) between 3 and 160),
  description text check (char_length(description) <= 4000),
  material_type public.material_type not null,
  course_id uuid not null references public.courses(id),
  branch_id uuid references public.branches(id),
  semester_id uuid not null references public.semesters(id),
  subject_id uuid references public.subjects(id) on delete set null,
  subject_code_text text check (char_length(subject_code_text) <= 20),
  academic_year text check (academic_year is null or academic_year ~ '^\d{4}-\d{2}$'),
  exam_session text check (char_length(exam_session) <= 60),
  text_content text check (char_length(text_content) <= 20000),
  file_path text,
  file_name text,
  file_size bigint check (file_size is null or (file_size > 0 and file_size <= 10485760)),
  mime_type text,
  file_hash text check (file_hash is null or file_hash ~ '^[a-f0-9]{64}$'),
  page_count integer check (page_count is null or page_count > 0),
  extracted_text text,
  analysis jsonb not null default '{}'::jsonb,
  show_contributor boolean not null default true,
  admin_note text,
  reviewed_by uuid references public.profiles(id) on delete set null,
  reviewed_at timestamptz,
  published_kind text check (published_kind is null or published_kind in ('material', 'paper', 'important_question')),
  published_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint submission_has_content check (file_path is not null or text_content is not null)
);

create index submissions_user_created_idx on public.student_submissions (user_id, created_at desc);
create index submissions_status_created_idx on public.student_submissions (status, created_at desc);
create index submissions_hash_idx on public.student_submissions (file_hash) where file_hash is not null;
create index submissions_subject_idx on public.student_submissions (subject_id);

create table public.study_materials (
  id uuid primary key default gen_random_uuid(),
  submission_id uuid unique references public.student_submissions(id) on delete set null,
  title text not null check (char_length(title) between 3 and 160),
  description text check (char_length(description) <= 4000),
  material_type public.material_type not null,
  course_id uuid not null references public.courses(id),
  branch_id uuid references public.branches(id),
  semester_id uuid not null references public.semesters(id),
  subject_id uuid references public.subjects(id) on delete set null,
  subject_code text,
  academic_year text,
  file_path text not null,
  file_name text not null,
  file_size bigint not null check (file_size > 0),
  mime_type text not null default 'application/pdf',
  page_count integer,
  file_hash text,
  contributor_id uuid references public.profiles(id) on delete set null,
  contributor_name text,
  download_count bigint not null default 0,
  is_verified boolean not null default true,
  is_published boolean not null default true,
  is_premium boolean not null default false,
  approved_by uuid references public.profiles(id) on delete set null,
  approved_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint materials_not_question_paper check (material_type <> 'question_paper')
);

create index materials_published_created_idx on public.study_materials (is_published, created_at desc);
create index materials_semester_idx on public.study_materials (semester_id);
create index materials_branch_idx on public.study_materials (branch_id);
create index materials_subject_idx on public.study_materials (subject_id);
create index materials_type_idx on public.study_materials (material_type);
create index materials_title_trgm_idx on public.study_materials using gin (title extensions.gin_trgm_ops);

create table public.previous_year_papers (
  id uuid primary key default gen_random_uuid(),
  submission_id uuid unique references public.student_submissions(id) on delete set null,
  title text not null check (char_length(title) between 3 and 160),
  description text check (char_length(description) <= 4000),
  course_id uuid not null references public.courses(id),
  branch_id uuid references public.branches(id),
  semester_id uuid not null references public.semesters(id),
  subject_id uuid references public.subjects(id) on delete set null,
  subject_code text,
  exam_session text not null check (char_length(exam_session) between 2 and 60),
  exam_year smallint not null check (exam_year between 1990 and 2100),
  exam_type text not null default 'regular'
    check (exam_type in ('regular', 'supplementary', 'improvement', 'model')),
  file_path text not null,
  file_name text not null,
  file_size bigint not null check (file_size > 0),
  mime_type text not null default 'application/pdf',
  page_count integer,
  file_hash text,
  contributor_id uuid references public.profiles(id) on delete set null,
  contributor_name text,
  download_count bigint not null default 0,
  is_verified boolean not null default true,
  is_published boolean not null default true,
  is_premium boolean not null default false,
  approved_by uuid references public.profiles(id) on delete set null,
  approved_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index papers_published_year_idx on public.previous_year_papers (is_published, exam_year desc);
create index papers_semester_idx on public.previous_year_papers (semester_id);
create index papers_branch_idx on public.previous_year_papers (branch_id);
create index papers_subject_idx on public.previous_year_papers (subject_id);
create index papers_title_trgm_idx on public.previous_year_papers using gin (title extensions.gin_trgm_ops);

create table public.important_questions (
  id uuid primary key default gen_random_uuid(),
  submission_id uuid unique references public.student_submissions(id) on delete set null,
  title text not null check (char_length(title) between 3 and 160),
  description text check (char_length(description) <= 4000),
  course_id uuid not null references public.courses(id),
  branch_id uuid references public.branches(id),
  semester_id uuid not null references public.semesters(id),
  subject_id uuid references public.subjects(id) on delete set null,
  subject_code text,
  academic_year text,
  content text check (char_length(content) <= 20000),
  file_path text,
  file_name text,
  file_size bigint,
  mime_type text,
  page_count integer,
  file_hash text,
  contributor_id uuid references public.profiles(id) on delete set null,
  contributor_name text,
  download_count bigint not null default 0,
  is_verified boolean not null default true,
  is_published boolean not null default true,
  is_premium boolean not null default false,
  approved_by uuid references public.profiles(id) on delete set null,
  approved_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint important_questions_has_content check (content is not null or file_path is not null)
);

create index iq_published_created_idx on public.important_questions (is_published, created_at desc);
create index iq_semester_idx on public.important_questions (semester_id);
create index iq_branch_idx on public.important_questions (branch_id);
create index iq_subject_idx on public.important_questions (subject_id);
create index iq_title_trgm_idx on public.important_questions using gin (title extensions.gin_trgm_ops);

create table public.educational_videos (
  id uuid primary key default gen_random_uuid(),
  youtube_video_id text not null check (youtube_video_id ~ '^[A-Za-z0-9_-]{11}$'),
  youtube_url text not null,
  title text not null check (char_length(title) between 3 and 160),
  description text check (char_length(description) <= 4000),
  course_id uuid not null references public.courses(id),
  branch_id uuid references public.branches(id),
  semester_id uuid not null references public.semesters(id),
  subject_id uuid references public.subjects(id) on delete set null,
  status public.content_status not null default 'pending',
  submitted_by uuid not null references public.profiles(id) on delete cascade,
  reviewed_by uuid references public.profiles(id) on delete set null,
  reviewed_at timestamptz,
  admin_note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint videos_unique_per_user unique (submitted_by, youtube_video_id)
);

create index videos_status_created_idx on public.educational_videos (status, created_at desc);
create index videos_submitter_idx on public.educational_videos (submitted_by);
create index videos_subject_idx on public.educational_videos (subject_id);
create index videos_semester_idx on public.educational_videos (semester_id);
create index videos_title_trgm_idx on public.educational_videos using gin (title extensions.gin_trgm_ops);

create table public.video_playlists (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(title) between 2 and 120),
  description text check (char_length(description) <= 2000),
  course_id uuid references public.courses(id),
  branch_id uuid references public.branches(id),
  semester_id uuid references public.semesters(id),
  subject_id uuid references public.subjects(id) on delete set null,
  is_public boolean not null default false,
  created_by uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.playlist_items (
  playlist_id uuid not null references public.video_playlists(id) on delete cascade,
  video_id uuid not null references public.educational_videos(id) on delete cascade,
  position integer not null default 0,
  added_at timestamptz not null default now(),
  primary key (playlist_id, video_id)
);

create table public.university_notifications (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(title) between 5 and 240),
  body text check (char_length(body) <= 20000),
  category public.notification_category not null default 'other',
  source_url text not null check (source_url ~ '^https?://'),
  source_name text not null default 'SBTE Kerala' check (char_length(source_name) between 2 and 120),
  published_on date,
  -- true only when an administrator has verified the original source.
  is_official boolean not null default false,
  status public.content_status not null default 'pending',
  submitted_by uuid references public.profiles(id) on delete set null,
  verified_by uuid references public.profiles(id) on delete set null,
  verified_at timestamptz,
  admin_note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index notifications_status_created_idx on public.university_notifications (status, created_at desc);
create index notifications_category_idx on public.university_notifications (category);
create index notifications_title_trgm_idx on public.university_notifications using gin (title extensions.gin_trgm_ops);

create table public.bookmarks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  material_id uuid references public.study_materials(id) on delete cascade,
  paper_id uuid references public.previous_year_papers(id) on delete cascade,
  important_question_id uuid references public.important_questions(id) on delete cascade,
  video_id uuid references public.educational_videos(id) on delete cascade,
  created_at timestamptz not null default now(),
  constraint bookmark_one_target check (num_nonnulls(material_id, paper_id, important_question_id, video_id) = 1)
);

create unique index bookmarks_user_material_idx on public.bookmarks (user_id, material_id) where material_id is not null;
create unique index bookmarks_user_paper_idx on public.bookmarks (user_id, paper_id) where paper_id is not null;
create unique index bookmarks_user_iq_idx on public.bookmarks (user_id, important_question_id) where important_question_id is not null;
create unique index bookmarks_user_video_idx on public.bookmarks (user_id, video_id) where video_id is not null;

create table public.download_records (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  material_id uuid references public.study_materials(id) on delete cascade,
  paper_id uuid references public.previous_year_papers(id) on delete cascade,
  important_question_id uuid references public.important_questions(id) on delete cascade,
  created_at timestamptz not null default now(),
  constraint download_one_target check (num_nonnulls(material_id, paper_id, important_question_id) = 1)
);

create index downloads_user_created_idx on public.download_records (user_id, created_at desc);

-- ------------------------------------------------------------ community ----
create table public.discussion_groups (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 2 and 120),
  slug text not null unique check (slug ~ '^[a-z0-9-]{2,100}$'),
  description text check (char_length(description) <= 500),
  group_type public.group_type not null default 'general',
  course_id uuid references public.courses(id) on delete cascade,
  branch_id uuid references public.branches(id) on delete cascade,
  semester_id uuid references public.semesters(id) on delete cascade,
  subject_id uuid references public.subjects(id) on delete cascade,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create index groups_type_idx on public.discussion_groups (group_type);
create index groups_subject_idx on public.discussion_groups (subject_id);

create table public.group_memberships (
  group_id uuid not null references public.discussion_groups(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (group_id, user_id)
);

create table public.chat_messages (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.discussion_groups(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  content text not null check (char_length(content) between 1 and 2000),
  is_hidden boolean not null default false,
  hidden_reason text,
  created_at timestamptz not null default now()
);

create index chat_group_created_idx on public.chat_messages (group_id, created_at desc);
create index chat_user_idx on public.chat_messages (user_id);

create table public.blocked_users (
  blocker_id uuid not null references public.profiles(id) on delete cascade,
  blocked_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id),
  constraint no_self_block check (blocker_id <> blocked_id)
);

create table public.doubt_questions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  title text not null check (char_length(title) between 8 and 200),
  body text not null check (char_length(body) between 15 and 8000),
  course_id uuid references public.courses(id),
  branch_id uuid references public.branches(id),
  semester_id uuid references public.semesters(id),
  subject_id uuid references public.subjects(id) on delete set null,
  is_resolved boolean not null default false,
  accepted_answer_id uuid,
  is_locked boolean not null default false,
  is_hidden boolean not null default false,
  hidden_reason text,
  view_count bigint not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index doubts_user_idx on public.doubt_questions (user_id);
create index doubts_subject_idx on public.doubt_questions (subject_id);
create index doubts_semester_idx on public.doubt_questions (semester_id);
create index doubts_created_idx on public.doubt_questions (created_at desc);
create index doubts_title_trgm_idx on public.doubt_questions using gin (title extensions.gin_trgm_ops);

create table public.doubt_answers (
  id uuid primary key default gen_random_uuid(),
  question_id uuid not null references public.doubt_questions(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  body text not null check (char_length(body) between 2 and 8000),
  is_accepted boolean not null default false,
  is_hidden boolean not null default false,
  hidden_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.doubt_questions
  add constraint doubts_accepted_answer_fkey
  foreign key (accepted_answer_id) references public.doubt_answers(id) on delete set null;

create index answers_question_idx on public.doubt_answers (question_id, created_at);
create index answers_user_idx on public.doubt_answers (user_id);

-- -------------------------------------------------- safety & moderation ----
create table public.reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid not null references public.profiles(id) on delete cascade,
  target_type public.report_target not null,
  target_id uuid not null,
  reason public.report_reason not null,
  details text check (char_length(details) <= 2000),
  status public.report_status not null default 'open',
  resolved_by uuid references public.profiles(id) on delete set null,
  resolved_at timestamptz,
  resolution_note text,
  created_at timestamptz not null default now(),
  constraint reports_unique_per_reporter unique (reporter_id, target_type, target_id)
);

create index reports_status_created_idx on public.reports (status, created_at desc);
create index reports_target_idx on public.reports (target_type, target_id);

-- Append-only audit trail. Rows are written only by SECURITY DEFINER functions
-- and triggers; there is no INSERT/UPDATE/DELETE policy for any client role.
create table public.moderation_logs (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid references public.profiles(id) on delete set null,
  action text not null,
  target_type text not null,
  target_id uuid,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index moderation_logs_created_idx on public.moderation_logs (created_at desc);
create index moderation_logs_actor_idx on public.moderation_logs (actor_id);

create table public.user_notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  type text not null,
  title text not null,
  body text,
  link text,
  is_read boolean not null default false,
  created_at timestamptz not null default now()
);

create index user_notifications_user_idx on public.user_notifications (user_id, is_read, created_at desc);

-- user_id becomes NULL when the auth user is deleted so the request survives
-- as an audit record.
create table public.account_deletion_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid unique references public.profiles(id) on delete set null,
  user_label text,
  reason text check (char_length(reason) <= 2000),
  status text not null default 'pending' check (status in ('pending', 'completed', 'cancelled')),
  requested_at timestamptz not null default now(),
  processed_by uuid references public.profiles(id) on delete set null,
  processed_at timestamptz,
  admin_note text
);

create table public.rate_limits (
  key text primary key,
  window_start timestamptz not null default now(),
  count integer not null default 0
);

create table public.analytics_daily (
  day date not null default current_date,
  path text not null,
  views bigint not null default 0,
  primary key (day, path)
);

-- Feature flags. Monetisation flags ship disabled.
create table public.app_settings (
  key text primary key,
  value jsonb not null,
  description text,
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------- updated_at triggers ----
create trigger submissions_set_updated_at before update on public.student_submissions
  for each row execute function public.tg_set_updated_at();
create trigger materials_set_updated_at before update on public.study_materials
  for each row execute function public.tg_set_updated_at();
create trigger papers_set_updated_at before update on public.previous_year_papers
  for each row execute function public.tg_set_updated_at();
create trigger iq_set_updated_at before update on public.important_questions
  for each row execute function public.tg_set_updated_at();
create trigger videos_set_updated_at before update on public.educational_videos
  for each row execute function public.tg_set_updated_at();
create trigger playlists_set_updated_at before update on public.video_playlists
  for each row execute function public.tg_set_updated_at();
create trigger notifications_set_updated_at before update on public.university_notifications
  for each row execute function public.tg_set_updated_at();
create trigger doubts_set_updated_at before update on public.doubt_questions
  for each row execute function public.tg_set_updated_at();
create trigger answers_set_updated_at before update on public.doubt_answers
  for each row execute function public.tg_set_updated_at();
create trigger app_settings_set_updated_at before update on public.app_settings
  for each row execute function public.tg_set_updated_at();
