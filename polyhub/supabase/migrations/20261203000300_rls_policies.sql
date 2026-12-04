-- ============================================================================
-- PolyHub 0003: Row Level Security, grants and realtime publication
--
-- Every table exposed through PostgREST has RLS enabled. Authorisation is
-- enforced here (in the database), never only in the UI.
-- ============================================================================

alter table public.institutions enable row level security;
alter table public.courses enable row level security;
alter table public.branches enable row level security;
alter table public.semesters enable row level security;
alter table public.subjects enable row level security;
alter table public.profiles enable row level security;
alter table public.user_roles enable row level security;
alter table public.student_submissions enable row level security;
alter table public.study_materials enable row level security;
alter table public.previous_year_papers enable row level security;
alter table public.important_questions enable row level security;
alter table public.educational_videos enable row level security;
alter table public.video_playlists enable row level security;
alter table public.playlist_items enable row level security;
alter table public.university_notifications enable row level security;
alter table public.bookmarks enable row level security;
alter table public.download_records enable row level security;
alter table public.discussion_groups enable row level security;
alter table public.group_memberships enable row level security;
alter table public.chat_messages enable row level security;
alter table public.blocked_users enable row level security;
alter table public.doubt_questions enable row level security;
alter table public.doubt_answers enable row level security;
alter table public.reports enable row level security;
alter table public.moderation_logs enable row level security;
alter table public.user_notifications enable row level security;
alter table public.account_deletion_requests enable row level security;
alter table public.rate_limits enable row level security;
alter table public.analytics_daily enable row level security;
alter table public.app_settings enable row level security;

-- ----------------------------------------------------------------- grants ----
grant usage on schema public to anon, authenticated;

-- Start from zero for the anonymous role and grant only public reads.
revoke all on all tables in schema public from anon;
grant select on
  public.institutions, public.courses, public.branches, public.semesters, public.subjects,
  public.study_materials, public.previous_year_papers, public.important_questions,
  public.educational_videos, public.university_notifications, public.app_settings
to anon;

revoke all on all tables in schema public from authenticated;
grant select, insert, update, delete on all tables in schema public to authenticated;

-- --------------------------------------------------- academic structure ----
create policy institutions_read on public.institutions
  for select to anon, authenticated using (true);
create policy institutions_write on public.institutions
  for all to authenticated
  using ((select public.is_super_admin())) with check ((select public.is_super_admin()));

create policy courses_read on public.courses
  for select to anon, authenticated using (true);
create policy courses_write on public.courses
  for all to authenticated
  using ((select public.is_super_admin())) with check ((select public.is_super_admin()));

create policy branches_read on public.branches
  for select to anon, authenticated using (true);
create policy branches_write on public.branches
  for all to authenticated
  using ((select public.is_super_admin())) with check ((select public.is_super_admin()));

create policy semesters_read on public.semesters
  for select to anon, authenticated using (true);
create policy semesters_write on public.semesters
  for all to authenticated
  using ((select public.is_super_admin())) with check ((select public.is_super_admin()));

create policy subjects_read on public.subjects
  for select to anon, authenticated using (true);
create policy subjects_write on public.subjects
  for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

-- ------------------------------------------------------- users and roles ----
-- Profiles are visible to signed-in users only. They never contain an email
-- address or phone number; those stay inside auth.users.
create policy profiles_read on public.profiles
  for select to authenticated using (true);
create policy profiles_update_self on public.profiles
  for update to authenticated
  using ((select auth.uid()) = id) with check ((select auth.uid()) = id);

create policy user_roles_read on public.user_roles
  for select to authenticated
  using ((select auth.uid()) = user_id or (select public.is_admin()));
-- No INSERT/UPDATE/DELETE policy: roles change only through admin_set_user_role().

-- ------------------------------------------------------------ submissions ----
create policy submissions_read on public.student_submissions
  for select to authenticated
  using ((select auth.uid()) = user_id or (select public.is_admin()));

create policy submissions_insert on public.student_submissions
  for insert to authenticated
  with check ((select auth.uid()) = user_id and (select public.is_active_user()));

create policy submissions_update on public.student_submissions
  for update to authenticated
  using ((select auth.uid()) = user_id or (select public.is_admin()))
  with check ((select auth.uid()) = user_id or (select public.is_admin()));

create policy submissions_delete on public.student_submissions
  for delete to authenticated
  using (
    ((select auth.uid()) = user_id and status in ('pending', 'needs_correction'))
    or (select public.is_admin())
  );

-- ---------------------------------------------------- published resources ----
create policy materials_read on public.study_materials
  for select to anon, authenticated
  using (is_published or (select public.is_admin()));
create policy materials_write on public.study_materials
  for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

create policy papers_read on public.previous_year_papers
  for select to anon, authenticated
  using (is_published or (select public.is_admin()));
create policy papers_write on public.previous_year_papers
  for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

create policy iq_read on public.important_questions
  for select to anon, authenticated
  using (is_published or (select public.is_admin()));
create policy iq_write on public.important_questions
  for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

-- ----------------------------------------------------------------- videos ----
create policy videos_read on public.educational_videos
  for select to anon, authenticated
  using (status = 'approved' or (select auth.uid()) = submitted_by or (select public.is_admin()));

create policy videos_insert on public.educational_videos
  for insert to authenticated
  with check ((select auth.uid()) = submitted_by and (select public.is_active_user()));

create policy videos_update on public.educational_videos
  for update to authenticated
  using ((select auth.uid()) = submitted_by or (select public.is_admin()))
  with check ((select auth.uid()) = submitted_by or (select public.is_admin()));

create policy videos_delete on public.educational_videos
  for delete to authenticated
  using (((select auth.uid()) = submitted_by and status = 'pending') or (select public.is_admin()));

create policy playlists_read on public.video_playlists
  for select to authenticated
  using (is_public or (select auth.uid()) = created_by or (select public.is_admin()));

create policy playlists_insert on public.video_playlists
  for insert to authenticated
  with check ((select auth.uid()) = created_by and (select public.is_active_user()));

create policy playlists_update on public.video_playlists
  for update to authenticated
  using ((select auth.uid()) = created_by or (select public.is_admin()))
  with check ((select auth.uid()) = created_by or (select public.is_admin()));

create policy playlists_delete on public.video_playlists
  for delete to authenticated
  using ((select auth.uid()) = created_by or (select public.is_admin()));

create policy playlist_items_read on public.playlist_items
  for select to authenticated
  using (exists (
    select 1 from public.video_playlists p
    where p.id = playlist_id
      and (p.is_public or p.created_by = (select auth.uid()) or (select public.is_admin()))
  ));

create policy playlist_items_write on public.playlist_items
  for all to authenticated
  using (exists (
    select 1 from public.video_playlists p
    where p.id = playlist_id
      and (p.created_by = (select auth.uid()) or (select public.is_admin()))
  ))
  with check (exists (
    select 1 from public.video_playlists p
    where p.id = playlist_id
      and (p.created_by = (select auth.uid()) or (select public.is_admin()))
  ));

-- ------------------------------------------------ university notifications ----
create policy notifications_read on public.university_notifications
  for select to anon, authenticated
  using (status = 'approved' or (select auth.uid()) = submitted_by or (select public.is_admin()));

create policy notifications_insert on public.university_notifications
  for insert to authenticated
  with check ((select auth.uid()) = submitted_by or (select public.is_admin()));

create policy notifications_update on public.university_notifications
  for update to authenticated
  using ((select auth.uid()) = submitted_by or (select public.is_admin()))
  with check ((select auth.uid()) = submitted_by or (select public.is_admin()));

create policy notifications_delete on public.university_notifications
  for delete to authenticated
  using (((select auth.uid()) = submitted_by and status = 'pending') or (select public.is_admin()));

-- ------------------------------------------------------ personal records ----
create policy bookmarks_own on public.bookmarks
  for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

create policy downloads_read_own on public.download_records
  for select to authenticated
  using ((select auth.uid()) = user_id);
-- Download rows are written only by record_download().

create policy user_notifications_read on public.user_notifications
  for select to authenticated using ((select auth.uid()) = user_id);
create policy user_notifications_update on public.user_notifications
  for update to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy user_notifications_delete on public.user_notifications
  for delete to authenticated using ((select auth.uid()) = user_id);

create policy deletion_requests_read on public.account_deletion_requests
  for select to authenticated
  using ((select auth.uid()) = user_id or (select public.is_admin()));
create policy deletion_requests_insert on public.account_deletion_requests
  for insert to authenticated
  with check ((select auth.uid()) = user_id);
create policy deletion_requests_update on public.account_deletion_requests
  for update to authenticated
  using ((select auth.uid()) = user_id or (select public.is_super_admin()))
  with check ((select auth.uid()) = user_id or (select public.is_super_admin()));

create or replace function public.tg_deletion_request_before_update()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if public.is_internal() or public.is_super_admin() then
    return new;
  end if;
  if auth.uid() is null or auth.uid() is distinct from old.user_id then
    raise exception 'forbidden';
  end if;
  if old.status <> 'pending' then
    raise exception 'request_locked';
  end if;
  if new.status <> 'cancelled'
     or new.user_id is distinct from old.user_id
     or new.processed_by is distinct from old.processed_by
     or new.admin_note is distinct from old.admin_note
     or new.reason is distinct from old.reason then
    raise exception 'forbidden_field_change';
  end if;
  new.processed_at := now();
  return new;
end;
$$;

create trigger deletion_requests_before_update
  before update on public.account_deletion_requests
  for each row execute function public.tg_deletion_request_before_update();

-- -------------------------------------------------------------- community ----
create policy groups_read on public.discussion_groups
  for select to authenticated
  using (is_active or (select public.is_admin()));
create policy groups_write on public.discussion_groups
  for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

create policy memberships_read on public.group_memberships
  for select to authenticated using ((select auth.uid()) = user_id);
create policy memberships_insert on public.group_memberships
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy memberships_delete on public.group_memberships
  for delete to authenticated using ((select auth.uid()) = user_id);

create policy chat_read on public.chat_messages
  for select to authenticated
  using (not is_hidden or (select auth.uid()) = user_id or (select public.is_admin()));
create policy chat_insert on public.chat_messages
  for insert to authenticated
  with check ((select auth.uid()) = user_id and (select public.is_active_user()));
create policy chat_update_admin on public.chat_messages
  for update to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
create policy chat_delete on public.chat_messages
  for delete to authenticated
  using ((select auth.uid()) = user_id or (select public.is_admin()));

create policy blocks_own on public.blocked_users
  for all to authenticated
  using ((select auth.uid()) = blocker_id) with check ((select auth.uid()) = blocker_id);

create policy doubts_read on public.doubt_questions
  for select to authenticated
  using (not is_hidden or (select auth.uid()) = user_id or (select public.is_admin()));
create policy doubts_insert on public.doubt_questions
  for insert to authenticated
  with check ((select auth.uid()) = user_id and (select public.is_active_user()));
create policy doubts_update on public.doubt_questions
  for update to authenticated
  using ((select auth.uid()) = user_id or (select public.is_admin()))
  with check ((select auth.uid()) = user_id or (select public.is_admin()));
create policy doubts_delete on public.doubt_questions
  for delete to authenticated
  using ((select auth.uid()) = user_id or (select public.is_admin()));

create policy answers_read on public.doubt_answers
  for select to authenticated
  using (not is_hidden or (select auth.uid()) = user_id or (select public.is_admin()));
create policy answers_insert on public.doubt_answers
  for insert to authenticated
  with check ((select auth.uid()) = user_id and (select public.is_active_user()));
create policy answers_update on public.doubt_answers
  for update to authenticated
  using ((select auth.uid()) = user_id or (select public.is_admin()))
  with check ((select auth.uid()) = user_id or (select public.is_admin()));
create policy answers_delete on public.doubt_answers
  for delete to authenticated
  using ((select auth.uid()) = user_id or (select public.is_admin()));

-- ------------------------------------------------------ reports and audit ----
create policy reports_read on public.reports
  for select to authenticated
  using ((select auth.uid()) = reporter_id or (select public.is_admin()));
create policy reports_insert on public.reports
  for insert to authenticated
  with check ((select auth.uid()) = reporter_id);
-- Reports are resolved only through admin_resolve_report().

create policy moderation_logs_read on public.moderation_logs
  for select to authenticated
  using ((select public.is_admin()));

create policy analytics_read on public.analytics_daily
  for select to authenticated
  using ((select public.is_admin()));

create policy app_settings_read on public.app_settings
  for select to anon, authenticated using (true);
create policy app_settings_write on public.app_settings
  for all to authenticated
  using ((select public.is_super_admin())) with check ((select public.is_super_admin()));

-- rate_limits has no policies: it is only reachable through check_rate_limit().

-- --------------------------------------------------------------- realtime ----
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'chat_messages'
    ) then
      alter publication supabase_realtime add table public.chat_messages;
    end if;
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'doubt_answers'
    ) then
      alter publication supabase_realtime add table public.doubt_answers;
    end if;
  end if;
end;
$$;
