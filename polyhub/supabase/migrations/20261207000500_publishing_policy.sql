-- ============================================================================
-- PolyHub 0024: publishing-policy separation, exception statistics and online video gate
--
-- UNAPPLIED implementation migration. Online educational resources and verified
-- official notifications publish only after their mandatory source checks;
-- student submissions remain admin-moderated.
-- No production data is changed by this file until an explicit staging/production
-- migration is approved. No video is downloaded or re-hosted.
-- ============================================================================

-- Verified online resources never enter student moderation. Enforce the same
-- fixed policy in SQL even if a legacy client still knows the old setting.
update public.app_settings
   set value = '"auto_publish"'::jsonb,
       description = 'Online resources publish automatically after every mandatory verification and safety check; student uploads use separate admin moderation'
 where key = 'ingestion.mode';

create or replace function public.tg_ingestion_mode_auto()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.key = 'ingestion.mode' and new.value is distinct from '"auto_publish"'::jsonb then
    raise exception 'online_review_mode_forbidden';
  end if;
  return new;
end;
$$;

revoke all on function public.tg_ingestion_mode_auto() from public, anon, authenticated;
drop trigger if exists ingestion_mode_auto on public.app_settings;
create trigger ingestion_mode_auto
  before insert or update on public.app_settings
  for each row execute function public.tg_ingestion_mode_auto();

-- Official SBTE notifications have their own verified-source workflow. The
-- retired review mode must never route them through routine admin approval.
update public.app_settings
   set value = '"auto_publish"'::jsonb,
       description = 'Official SBTE notifications auto-publish after mandatory official-source and duplicate checks; student submissions use separate admin moderation'
 where key = 'notifications.sync_mode';

create or replace function public.tg_notification_sync_mode_auto()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.key = 'notifications.sync_mode' and new.value is distinct from '"auto_publish"'::jsonb then
    raise exception 'notification_review_mode_forbidden';
  end if;
  return new;
end;
$$;

revoke all on function public.tg_notification_sync_mode_auto() from public, anon, authenticated;
drop trigger if exists notification_sync_mode_auto on public.app_settings;
create trigger notification_sync_mode_auto
  before insert or update on public.app_settings
  for each row execute function public.tg_notification_sync_mode_auto();

-- Students already cannot call admin_approve_submission, and administrators must
-- never approve their own submission. Enforce the latter in the database as a
-- final guard for every approval path.
create or replace function public.tg_student_submission_no_self_approval()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.status = 'approved' and old.status <> 'approved' then
    if new.user_id = auth.uid() or new.reviewed_by is null or new.reviewed_by = new.user_id then
      raise exception 'self_approval_forbidden';
    end if;
  end if;
  return new;
end;
$$;

revoke all on function public.tg_student_submission_no_self_approval() from public, anon, authenticated;
drop trigger if exists student_submissions_no_self_approval on public.student_submissions;
create trigger student_submissions_no_self_approval
  before update on public.student_submissions
  for each row execute function public.tg_student_submission_no_self_approval();

-- Separate counters make the three workflows visible instead of mixing online
-- resources into the student moderation queue.
create or replace function public.admin_publishing_stats()
returns jsonb
language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_admin() then raise exception 'admin_session_required'; end if;
  return jsonb_build_object(
    'online_auto_published', (
      select count(*) from (
        select id from public.study_materials
         where is_published and submission_id is null and ingestion_source is not null
        union all
        select id from public.previous_year_papers
         where is_published and submission_id is null and ingestion_source is not null
        union all
        select id from public.important_questions
         where is_published and submission_id is null and ingestion_source is not null
        union all
        select id from public.educational_videos
         where status = 'approved' and content_origin in ('official', 'third_party')
      ) online_resources
    ),
    'student_pending', (select count(*) from public.student_submissions where status in ('pending', 'reported')),
    'student_approved', (select count(*) from public.student_submissions where status = 'approved'),
    'student_rejected', (select count(*) from public.student_submissions where status = 'rejected'),
    'online_quarantined', (select count(*) from public.resource_ingestion_items where status = 'quarantined'),
    'online_exception_queue', (select count(*) from public.resource_ingestion_items where status in ('quarantined', 'duplicate')),
    'failed_verification', (
      select count(distinct a.ingestion_item_id)
        from public.resource_assessments a
        join public.resource_ingestion_items i on i.id = a.ingestion_item_id
       where i.status = 'quarantined' and a.status = 'quarantined'
    ),
    'online_failed_processing', (select count(*) from public.resource_ingestion_items where status = 'failed'),
    'duplicate_resources', (select count(*) from public.resource_ingestion_items where status = 'duplicate'),
    'official_notifications_published', (select count(*) from public.university_notifications where status = 'approved' and is_official)
  );
end;
$$;

revoke all on function public.admin_publishing_stats() from public, anon, authenticated;
grant execute on function public.admin_publishing_stats() to authenticated;

-- Official video labels require an explicit administrator-managed channel
-- allowlist. Third-party videos may publish automatically after verification but
-- are never labelled official.
create table if not exists public.official_video_channels (
  channel_id text primary key check (channel_id ~ '^[A-Za-z0-9_-]{10,80}$'),
  channel_name text not null check (char_length(channel_name) between 2 and 160),
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);

alter table public.official_video_channels enable row level security;
revoke all on public.official_video_channels from public, anon, authenticated;
grant select, insert, update, delete on public.official_video_channels to authenticated;

drop policy if exists official_video_channels_admin_read on public.official_video_channels;
create policy official_video_channels_admin_read on public.official_video_channels
  for select to authenticated using ((select public.is_admin()));
drop policy if exists official_video_channels_admin_insert on public.official_video_channels;
create policy official_video_channels_admin_insert on public.official_video_channels
  for insert to authenticated with check ((select public.is_admin()));
drop policy if exists official_video_channels_admin_update on public.official_video_channels;
create policy official_video_channels_admin_update on public.official_video_channels
  for update to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
drop policy if exists official_video_channels_admin_delete on public.official_video_channels;
create policy official_video_channels_admin_delete on public.official_video_channels
  for delete to authenticated using ((select public.is_admin()));

-- Internal ingestion may insert an already-verified online video. Normal user
-- inserts still become pending student submissions and cannot set review fields.
create or replace function public.tg_video_before_insert()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if public.is_internal() then
    return new;
  end if;
  if not public.is_active_user() then
    raise exception 'account_suspended';
  end if;
  new.status := 'pending';
  new.reviewed_by := null;
  new.reviewed_at := null;
  new.admin_note := null;
  perform public.assert_rate_limit('video', 15, 3600);
  return new;
end;
$$;

revoke all on function public.tg_video_before_insert() from public, anon, authenticated;
drop trigger if exists videos_before_insert on public.educational_videos;
create trigger videos_before_insert
  before insert on public.educational_videos
  for each row execute function public.tg_video_before_insert();

-- Automatic online-video publication. The caller must be an administrator
-- session (the same boundary as PDF ingestion); no service-role key is added.
-- Every mandatory evidence check must pass before the approved row is inserted.
create or replace function public.resource_ingestion_publish_online_video(
  p_video jsonb,
  p_assessment jsonb
)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_video_id text := nullif(btrim(p_video ->> 'videoId'), '');
  v_source_url text := nullif(btrim(p_video ->> 'sourceUrl'), '');
  v_title text := nullif(btrim(p_video ->> 'title'), '');
  v_course uuid := nullif(p_video ->> 'courseId', '')::uuid;
  v_branch uuid := nullif(p_video ->> 'branchId', '')::uuid;
  v_semester uuid := nullif(p_video ->> 'semesterId', '')::uuid;
  v_subject uuid := nullif(p_video ->> 'subjectId', '')::uuid;
  v_revision text := nullif(p_video ->> 'revision', '');
  v_origin text := nullif(p_video ->> 'contentOrigin', '');
  v_channel_id text := nullif(p_video ->> 'channelId', '');
  v_official boolean := coalesce((p_video ->> 'isOfficial')::boolean, false);
  v_subject_row public.subjects%rowtype;
  v_checks jsonb := p_assessment -> 'checks';
  v_check jsonb;
  v_status text;
  v_id uuid;
begin
  if not public.is_admin() then raise exception 'admin_session_required'; end if;
  if jsonb_typeof(p_assessment) <> 'object'
     or jsonb_typeof(v_checks) <> 'object'
     or coalesce((p_assessment ->> 'deterministicGate')::boolean, false) is not true
     or p_assessment ->> 'status' is distinct from 'verified' then
    raise exception 'verification_evidence_required';
  end if;
  for v_check in select value from jsonb_each(v_checks) loop
    v_status := v_check ->> 'status';
    if v_status not in ('pass', 'not_applicable') then
      raise exception 'mandatory_checks_failed';
    end if;
  end loop;
  if (v_checks -> 'source_authenticity' ->> 'status') is distinct from 'pass'
     or (v_checks -> 'source_trust' ->> 'status') is distinct from 'pass'
     or (v_checks -> 'document_integrity' ->> 'status') is distinct from 'pass'
     or (v_checks -> 'subject_identification' ->> 'status') is distinct from 'pass'
     or (v_checks -> 'subject_code' ->> 'status') is distinct from 'pass'
     or (v_checks -> 'department_mapping' ->> 'status') is distinct from 'pass'
     or (v_checks -> 'semester_mapping' ->> 'status') is distinct from 'pass'
     or (v_checks -> 'revision' ->> 'status') is distinct from 'pass'
     or (v_checks -> 'duplicate_detection' ->> 'status') is distinct from 'pass'
     or (v_checks -> 'provenance_licensing' ->> 'status') is distinct from 'pass'
     or (v_checks -> 'educational_relevance' ->> 'status') is distinct from 'pass'
     or (v_checks -> 'completeness' ->> 'status') is distinct from 'pass'
     or (v_checks -> 'outdated_or_irrelevant' ->> 'status') is distinct from 'pass'
     or (v_checks -> 'safety_checks' ->> 'status') is distinct from 'pass'
     or (v_checks -> 'ocr_confidence' ->> 'status') is null
     or (v_checks -> 'ocr_confidence' ->> 'status') not in ('pass', 'not_applicable') then
    raise exception 'mandatory_checks_failed';
  end if;

  if v_video_id is null or v_video_id !~ '^[A-Za-z0-9_-]{11}$'
     or v_source_url is distinct from ('https://www.youtube.com/watch?v=' || v_video_id)
     or char_length(v_title) not between 3 and 160
     or v_course is null or v_semester is null or v_subject is null
     or v_revision is null or v_origin not in ('official', 'third_party')
     or v_channel_id is null or v_channel_id !~ '^[A-Za-z0-9_-]{10,80}$' then
    raise exception 'invalid_video_metadata';
  end if;
  if v_official or v_origin = 'official' then
    if not exists (select 1 from public.official_video_channels c where c.channel_id = v_channel_id) then
      raise exception 'official_channel_not_allowlisted';
    end if;
  end if;

  select * into v_subject_row from public.subjects s
   where s.id = v_subject and s.is_active = true
     and s.course_id = v_course and s.semester_id = v_semester
     and s.revision = v_revision
     and (
       (s.branch_id is not null and s.branch_id = v_branch)
       or (s.branch_id is null and (v_branch is null or s.applicable_branch_ids is null or v_branch = any(s.applicable_branch_ids)))
     );
  if not found then raise exception 'subject_mismatch'; end if;

  -- Serialise automatic publication for the same video across administrators.
  -- The pre-insert check alone is racy because the legacy schema permits the
  -- same YouTube id for different submitters.
  perform pg_advisory_xact_lock(hashtext('polyhub:online_video:' || v_video_id));
  if exists (
    select 1 from public.educational_videos v
     where v.youtube_video_id = v_video_id and v.status in ('pending', 'approved')
  ) then raise exception 'duplicate_resource'; end if;

  perform set_config('polyhub.internal', 'on', true);
  insert into public.educational_videos (
    youtube_video_id, youtube_url, title, description, course_id, branch_id, semester_id, subject_id,
    status, submitted_by, reviewed_by, reviewed_at, revision, channel_id, channel_name, source_url,
    language, chapter, content_origin, is_official, discovered_at, source_snapshot, verification_status
  ) values (
    v_video_id, v_source_url, v_title, left(coalesce(p_video ->> 'description', ''), 4000),
    v_course, v_branch, v_semester, v_subject, 'approved', auth.uid(), auth.uid(), now(),
    v_revision, v_channel_id, left(coalesce(p_video ->> 'channelName', ''), 160), v_source_url,
    nullif(left(p_video ->> 'language', 40), ''), nullif(left(p_video ->> 'chapter', 160), ''),
    v_origin::public.content_origin, v_official, now(), coalesce(p_video -> 'sourceSnapshot', '{}'::jsonb), 'verified'
  ) returning id into v_id;

  insert into public.resource_assessments (
    resource_kind, resource_id, status, assessment, created_by
  ) values ('video', v_id, 'verified', p_assessment, auth.uid());

  insert into public.moderation_logs (actor_id, action, target_type, target_id, details)
  values (
    auth.uid(), 'online_video_auto_published', 'video', v_id,
    jsonb_build_object('source_url', v_source_url, 'revision', v_revision, 'channel_id', v_channel_id)
  );
  return v_id;
end;
$$;

revoke all on function public.resource_ingestion_publish_online_video(jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.resource_ingestion_publish_online_video(jsonb, jsonb) to authenticated;
