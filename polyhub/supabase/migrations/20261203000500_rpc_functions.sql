-- ============================================================================
-- PolyHub 0005: RPC functions (public helpers + administrator actions)
-- All are SECURITY DEFINER with an empty search_path and check the caller's
-- role through auth.uid() before doing anything privileged.
-- ============================================================================

-- ------------------------------------------------------------ public RPCs ----
create or replace function public.is_username_available(p_username text)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select lower(btrim(p_username)) ~ '^[a-z0-9_]{3,24}$'
     and not exists (
       select 1 from public.profiles p where p.username = lower(btrim(p_username))
     );
$$;

-- Returns counts only, never titles or owners of other students' uploads.
create or replace function public.check_duplicate_hash(p_hash text)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'authentication_required';
  end if;
  if p_hash is null or p_hash !~ '^[a-f0-9]{64}$' then
    raise exception 'invalid_hash';
  end if;

  return jsonb_build_object(
    'own_matches', (
      select count(*) from public.student_submissions s
      where s.file_hash = p_hash and s.status <> 'rejected' and s.user_id = auth.uid()
    ),
    'other_matches', (
      select count(*) from public.student_submissions s
      where s.file_hash = p_hash and s.status <> 'rejected' and s.user_id <> auth.uid()
    ),
    'published_matches', (
      (select count(*) from public.study_materials m where m.file_hash = p_hash)
      + (select count(*) from public.previous_year_papers p where p.file_hash = p_hash)
      + (select count(*) from public.important_questions q where q.file_hash = p_hash)
    )
  );
end;
$$;

create or replace function public.record_download(p_kind text, p_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    -- Anonymous visitors only bump the public counter.
    if p_kind = 'material' then
      update public.study_materials set download_count = download_count + 1
        where id = p_id and is_published;
    elsif p_kind = 'paper' then
      update public.previous_year_papers set download_count = download_count + 1
        where id = p_id and is_published;
    elsif p_kind = 'important_question' then
      update public.important_questions set download_count = download_count + 1
        where id = p_id and is_published;
    else
      raise exception 'invalid_kind';
    end if;
    if not found then
      raise exception 'resource_not_found';
    end if;
    return;
  end if;

  if not public.is_active_user() then
    raise exception 'account_suspended';
  end if;
  perform public.assert_rate_limit('download_' || p_kind, 60, 3600);

  if p_kind = 'material' then
    if not exists (select 1 from public.study_materials where id = p_id and is_published) then
      raise exception 'resource_not_found';
    end if;
    insert into public.download_records (user_id, material_id) values (v_uid, p_id);
  elsif p_kind = 'paper' then
    if not exists (select 1 from public.previous_year_papers where id = p_id and is_published) then
      raise exception 'resource_not_found';
    end if;
    insert into public.download_records (user_id, paper_id) values (v_uid, p_id);
  elsif p_kind = 'important_question' then
    if not exists (select 1 from public.important_questions where id = p_id and is_published) then
      raise exception 'resource_not_found';
    end if;
    insert into public.download_records (user_id, important_question_id) values (v_uid, p_id);
  else
    raise exception 'invalid_kind';
  end if;
end;
$$;

-- Privacy-preserving page analytics: one aggregated row per day and route.
create or replace function public.track_page_view(p_path text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_path text := left(coalesce(p_path, ''), 120);
begin
  if v_path !~ '^/[A-Za-z0-9/_-]*$' then
    return;
  end if;
  -- Collapse detail pages: /materials/<id> -> /materials/:id
  v_path := regexp_replace(v_path, '^/([a-z-]+)/[^/]+$', '/\1/:id');

  insert into public.analytics_daily (day, path, views)
  values (current_date, v_path, 1)
  on conflict (day, path) do update
    set views = public.analytics_daily.views + 1;
end;
$$;

create or replace function public.global_search(p_query text, p_limit integer default 20)
returns table (
  kind text,
  id uuid,
  title text,
  subtitle text,
  subject_code text,
  semester_number smallint,
  branch_name text,
  url text,
  created_at timestamptz
)
language sql stable security definer set search_path = ''
as $$
  with q as (select '%' || btrim(coalesce(p_query, '')) || '%' as pat)
  select * from (
    select 'material'::text as kind, m.id, m.title, coalesce(m.description, '') as subtitle,
           m.subject_code, s.number as semester_number, b.name as branch_name,
           '/materials/' || m.id::text as url, m.created_at
      from public.study_materials m
      left join public.semesters s on s.id = m.semester_id
      left join public.branches b on b.id = m.branch_id, q
     where m.is_published
       and (m.title ilike q.pat or m.description ilike q.pat or m.subject_code ilike q.pat)
    union all
    select 'paper', p.id, p.title, coalesce(p.description, ''), p.subject_code, s.number, b.name,
           '/question-papers/' || p.id::text, p.created_at
      from public.previous_year_papers p
      left join public.semesters s on s.id = p.semester_id
      left join public.branches b on b.id = p.branch_id, q
     where p.is_published
       and (p.title ilike q.pat or p.description ilike q.pat or p.subject_code ilike q.pat)
    union all
    select 'important_question', i.id, i.title, coalesce(i.description, ''), i.subject_code, s.number, b.name,
           '/important-questions/' || i.id::text, i.created_at
      from public.important_questions i
      left join public.semesters s on s.id = i.semester_id
      left join public.branches b on b.id = i.branch_id, q
     where i.is_published
       and (i.title ilike q.pat or i.description ilike q.pat or i.subject_code ilike q.pat)
    union all
    select 'video', v.id, v.title, coalesce(v.description, ''), null::text, s.number, b.name,
           '/videos/' || v.id::text, v.created_at
      from public.educational_videos v
      left join public.semesters s on s.id = v.semester_id
      left join public.branches b on b.id = v.branch_id, q
     where v.status = 'approved'
       and (v.title ilike q.pat or v.description ilike q.pat)
    union all
    select 'notification', n.id, n.title, left(coalesce(n.body, ''), 160), null::text, null::smallint, null::text,
           '/notifications/' || n.id::text, n.created_at
      from public.university_notifications n, q
     where n.status = 'approved' and (n.title ilike q.pat or n.body ilike q.pat)
    union all
    select 'doubt', d.id, d.title, left(d.body, 160), null::text, s.number, b.name,
           '/doubts/' || d.id::text, d.created_at
      from public.doubt_questions d
      left join public.semesters s on s.id = d.semester_id
      left join public.branches b on b.id = d.branch_id, q
     where auth.uid() is not null and not d.is_hidden
       and (d.title ilike q.pat or d.body ilike q.pat)
  ) r
  order by created_at desc
  limit greatest(1, least(coalesce(p_limit, 20), 50));
$$;

-- ------------------------------------------------------ authenticated RPCs ----
create or replace function public.accept_doubt_answer(p_answer_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_answer public.doubt_answers%rowtype;
  v_question public.doubt_questions%rowtype;
begin
  if auth.uid() is null then
    raise exception 'authentication_required';
  end if;

  select * into v_answer from public.doubt_answers where id = p_answer_id and not is_hidden;
  if not found then
    raise exception 'answer_not_found';
  end if;

  select * into v_question from public.doubt_questions where id = v_answer.question_id;
  if v_question.user_id <> auth.uid() then
    raise exception 'only_question_author_can_accept';
  end if;

  perform set_config('polyhub.internal', 'on', true);

  update public.doubt_answers set is_accepted = false
    where question_id = v_question.id and is_accepted and id <> p_answer_id;
  update public.doubt_answers set is_accepted = true where id = p_answer_id;
  update public.doubt_questions
     set accepted_answer_id = p_answer_id, is_resolved = true
   where id = v_question.id;

  if v_answer.user_id <> auth.uid() then
    insert into public.user_notifications (user_id, type, title, body, link)
    values (v_answer.user_id, 'answer_accepted', 'Your answer was marked as the best answer',
            left(v_question.title, 120), '/doubts/' || v_question.id::text);
  end if;
end;
$$;

create or replace function public.increment_doubt_view(p_question_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is null then
    return;
  end if;
  update public.doubt_questions set view_count = view_count + 1 where id = p_question_id;
end;
$$;

create or replace function public.mark_all_notifications_read()
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  update public.user_notifications set is_read = true
   where user_id = auth.uid() and not is_read;
end;
$$;

create or replace function public.request_account_deletion(p_reason text default null)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'authentication_required';
  end if;
  if exists (
    select 1 from public.account_deletion_requests
     where user_id = auth.uid() and status = 'pending'
  ) then
    raise exception 'deletion_request_already_pending';
  end if;

  insert into public.account_deletion_requests (user_id, user_label, reason, status, requested_at)
  values (
    auth.uid(),
    (select p.username from public.profiles p where p.id = auth.uid()),
    left(p_reason, 2000),
    'pending',
    now()
  )
  on conflict (user_id) do update
    set status = 'pending',
        reason = excluded.reason,
        requested_at = now(),
        processed_by = null,
        processed_at = null,
        admin_note = null;
end;
$$;

create or replace function public.cancel_account_deletion()
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  update public.account_deletion_requests
     set status = 'cancelled', processed_at = now()
   where user_id = auth.uid() and status = 'pending';
  if not found then
    raise exception 'no_pending_request';
  end if;
end;
$$;

-- ------------------------------------------------------------- admin RPCs ----
-- Approves a submission and publishes it into the correct table in one
-- transaction. The caller must first copy the private file into the public
-- "materials" bucket and pass its path as p_public_file_path.
create or replace function public.admin_approve_submission(
  p_submission_id uuid,
  p_overrides jsonb default '{}'::jsonb,
  p_public_file_path text default null
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_sub public.student_submissions%rowtype;
  v_admin uuid := auth.uid();
  v_title text;
  v_description text;
  v_type public.material_type;
  v_course uuid;
  v_branch uuid;
  v_semester uuid;
  v_subject uuid;
  v_subject_code text;
  v_academic_year text;
  v_exam_session text;
  v_exam_year smallint;
  v_exam_type text;
  v_contributor_name text;
  v_resource_id uuid;
  v_kind text;
begin
  if not public.is_admin() then
    raise exception 'forbidden';
  end if;

  select * into v_sub from public.student_submissions where id = p_submission_id;
  if not found then
    raise exception 'submission_not_found';
  end if;
  if v_sub.status = 'approved' then
    raise exception 'already_approved';
  end if;

  v_title := coalesce(nullif(btrim(p_overrides->>'title'), ''), v_sub.title);
  v_description := case when p_overrides ? 'description' then p_overrides->>'description' else v_sub.description end;
  v_type := case when p_overrides ? 'material_type' then (p_overrides->>'material_type')::public.material_type else v_sub.material_type end;
  v_course := case when p_overrides ? 'course_id' then (p_overrides->>'course_id')::uuid else v_sub.course_id end;
  v_branch := case when p_overrides ? 'branch_id' then (p_overrides->>'branch_id')::uuid else v_sub.branch_id end;
  v_semester := case when p_overrides ? 'semester_id' then (p_overrides->>'semester_id')::uuid else v_sub.semester_id end;
  v_subject := case when p_overrides ? 'subject_id' then (p_overrides->>'subject_id')::uuid else v_sub.subject_id end;
  v_academic_year := case when p_overrides ? 'academic_year' then p_overrides->>'academic_year' else v_sub.academic_year end;
  v_exam_session := case when p_overrides ? 'exam_session' then p_overrides->>'exam_session' else v_sub.exam_session end;

  if char_length(v_title) not between 3 and 160 then
    raise exception 'invalid_title';
  end if;
  if v_academic_year is not null and v_academic_year !~ '^\d{4}-\d{2}$' then
    raise exception 'invalid_academic_year';
  end if;
  if not exists (select 1 from public.semesters s where s.id = v_semester and s.course_id = v_course) then
    raise exception 'semester_course_mismatch';
  end if;
  if v_branch is not null and not exists (
    select 1 from public.branches b where b.id = v_branch and b.course_id = v_course
  ) then
    raise exception 'branch_course_mismatch';
  end if;

  if v_subject is not null then
    select s.code into v_subject_code
      from public.subjects s
     where s.id = v_subject
       and s.semester_id = v_semester
       and s.course_id = v_course
       and (s.branch_id is null or v_branch is null or s.branch_id = v_branch);
    if not found then
      raise exception 'subject_mismatch';
    end if;
  else
    v_subject_code := coalesce(nullif(btrim(p_overrides->>'subject_code'), ''), v_sub.subject_code_text);
  end if;

  if v_sub.file_path is not null then
    if p_public_file_path is null or not exists (
      select 1 from storage.objects o
       where o.bucket_id = 'materials' and o.name = p_public_file_path
    ) then
      raise exception 'published_file_missing';
    end if;
  end if;

  if v_sub.show_contributor then
    select p.display_name into v_contributor_name from public.profiles p where p.id = v_sub.user_id;
  end if;

  perform set_config('polyhub.internal', 'on', true);

  if v_type = 'question_paper' then
    v_kind := 'paper';
    if p_overrides ? 'exam_year' and (p_overrides->>'exam_year') ~ '^\d{4}$' then
      v_exam_year := (p_overrides->>'exam_year')::smallint;
    else
      v_exam_year := (regexp_match(
        coalesce(v_exam_session, '') || ' ' || coalesce(v_academic_year, ''), '(19|20)\d{2}'
      ))[1]::smallint;
    end if;
    if v_exam_year is null or v_exam_year < 1990 or v_exam_year > 2100 then
      v_exam_year := extract(year from now())::smallint;
    end if;
    if v_exam_session is null or btrim(v_exam_session) = '' then
      v_exam_session := v_exam_year::text;
    end if;
    v_exam_type := coalesce(nullif(p_overrides->>'exam_type', ''), 'regular');
    if v_exam_type not in ('regular', 'supplementary', 'improvement', 'model') then
      raise exception 'invalid_exam_type';
    end if;

    insert into public.previous_year_papers (
      submission_id, title, description, course_id, branch_id, semester_id, subject_id, subject_code,
      exam_session, exam_year, exam_type, file_path, file_name, file_size, mime_type, page_count, file_hash,
      contributor_id, contributor_name, approved_by
    ) values (
      v_sub.id, v_title, v_description, v_course, v_branch, v_semester, v_subject, v_subject_code,
      left(v_exam_session, 60), v_exam_year, v_exam_type, p_public_file_path, v_sub.file_name, v_sub.file_size,
      coalesce(v_sub.mime_type, 'application/pdf'), v_sub.page_count, v_sub.file_hash,
      v_sub.user_id, v_contributor_name, v_admin
    ) returning id into v_resource_id;

  elsif v_type = 'important_questions' then
    v_kind := 'important_question';
    insert into public.important_questions (
      submission_id, title, description, course_id, branch_id, semester_id, subject_id, subject_code,
      academic_year, content, file_path, file_name, file_size, mime_type, page_count, file_hash,
      contributor_id, contributor_name, approved_by
    ) values (
      v_sub.id, v_title, v_description, v_course, v_branch, v_semester, v_subject, v_subject_code,
      v_academic_year, v_sub.text_content, p_public_file_path, v_sub.file_name, v_sub.file_size,
      v_sub.mime_type, v_sub.page_count, v_sub.file_hash,
      v_sub.user_id, v_contributor_name, v_admin
    ) returning id into v_resource_id;

  else
    v_kind := 'material';
    insert into public.study_materials (
      submission_id, title, description, material_type, course_id, branch_id, semester_id, subject_id, subject_code,
      academic_year, file_path, file_name, file_size, mime_type, page_count, file_hash,
      contributor_id, contributor_name, approved_by
    ) values (
      v_sub.id, v_title, v_description, v_type, v_course, v_branch, v_semester, v_subject, v_subject_code,
      v_academic_year, p_public_file_path, v_sub.file_name, v_sub.file_size,
      coalesce(v_sub.mime_type, 'application/pdf'), v_sub.page_count, v_sub.file_hash,
      v_sub.user_id, v_contributor_name, v_admin
    ) returning id into v_resource_id;
  end if;

  update public.student_submissions
     set status = 'approved',
         title = v_title,
         description = v_description,
         material_type = v_type,
         course_id = v_course,
         branch_id = v_branch,
         semester_id = v_semester,
         subject_id = v_subject,
         subject_code_text = v_subject_code,
         academic_year = v_academic_year,
         exam_session = v_exam_session,
         reviewed_by = v_admin,
         reviewed_at = now(),
         admin_note = coalesce(p_overrides->>'admin_note', admin_note),
         published_kind = v_kind,
         published_id = v_resource_id
   where id = p_submission_id;

  insert into public.moderation_logs (actor_id, action, target_type, target_id, details)
  values (v_admin, 'submission_approved', 'submission', p_submission_id,
          jsonb_build_object('published_kind', v_kind, 'published_id', v_resource_id, 'overrides', p_overrides));

  insert into public.user_notifications (user_id, type, title, body, link)
  values (v_sub.user_id, 'submission_approved', 'Your material was approved and published',
          left(v_title, 120),
          case v_kind
            when 'paper' then '/question-papers/' || v_resource_id::text
            when 'important_question' then '/important-questions/' || v_resource_id::text
            else '/materials/' || v_resource_id::text
          end);

  return jsonb_build_object('kind', v_kind, 'id', v_resource_id);
end;
$$;

create or replace function public.admin_review_submission(
  p_submission_id uuid,
  p_action text,
  p_note text default null
)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_sub public.student_submissions%rowtype;
  v_status public.submission_status;
begin
  if not public.is_admin() then
    raise exception 'forbidden';
  end if;
  if p_action not in ('reject', 'request_correction', 'report') then
    raise exception 'invalid_action';
  end if;

  select * into v_sub from public.student_submissions where id = p_submission_id;
  if not found then
    raise exception 'submission_not_found';
  end if;
  if v_sub.status = 'approved' then
    raise exception 'already_approved';
  end if;

  v_status := case p_action
    when 'reject' then 'rejected'::public.submission_status
    when 'request_correction' then 'needs_correction'::public.submission_status
    else 'reported'::public.submission_status
  end;

  perform set_config('polyhub.internal', 'on', true);

  update public.student_submissions
     set status = v_status, reviewed_by = auth.uid(), reviewed_at = now(), admin_note = p_note
   where id = p_submission_id;

  insert into public.moderation_logs (actor_id, action, target_type, target_id, details)
  values (auth.uid(), 'submission_' || p_action, 'submission', p_submission_id,
          jsonb_build_object('note', p_note, 'previous_status', v_sub.status));

  if p_action = 'reject' then
    insert into public.user_notifications (user_id, type, title, body, link)
    values (v_sub.user_id, 'submission_rejected', 'Your submission was not approved',
            coalesce(left(p_note, 300), left(v_sub.title, 120)), '/dashboard?tab=uploads');
  elsif p_action = 'request_correction' then
    insert into public.user_notifications (user_id, type, title, body, link)
    values (v_sub.user_id, 'submission_correction', 'Please correct your submission',
            coalesce(left(p_note, 300), left(v_sub.title, 120)), '/dashboard?tab=uploads');
  end if;
end;
$$;

create or replace function public.admin_review_video(
  p_video_id uuid,
  p_action text,
  p_note text default null
)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_video public.educational_videos%rowtype;
begin
  if not public.is_admin() then
    raise exception 'forbidden';
  end if;
  if p_action not in ('approve', 'reject') then
    raise exception 'invalid_action';
  end if;

  select * into v_video from public.educational_videos where id = p_video_id;
  if not found then
    raise exception 'video_not_found';
  end if;

  perform set_config('polyhub.internal', 'on', true);

  update public.educational_videos
     set status = case when p_action = 'approve' then 'approved' else 'rejected' end::public.content_status,
         reviewed_by = auth.uid(), reviewed_at = now(), admin_note = p_note
   where id = p_video_id;

  insert into public.moderation_logs (actor_id, action, target_type, target_id, details)
  values (auth.uid(), 'video_' || p_action, 'video', p_video_id, jsonb_build_object('note', p_note));

  insert into public.user_notifications (user_id, type, title, body, link)
  values (v_video.submitted_by,
          'video_' || p_action,
          case when p_action = 'approve' then 'Your video was approved' else 'Your video was not approved' end,
          coalesce(left(p_note, 300), left(v_video.title, 120)),
          '/videos/' || p_video_id::text);
end;
$$;

create or replace function public.admin_review_notification(
  p_notification_id uuid,
  p_action text,
  p_note text default null
)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_notification public.university_notifications%rowtype;
begin
  if not public.is_admin() then
    raise exception 'forbidden';
  end if;
  if p_action not in ('approve', 'reject') then
    raise exception 'invalid_action';
  end if;

  select * into v_notification from public.university_notifications where id = p_notification_id;
  if not found then
    raise exception 'notification_not_found';
  end if;

  perform set_config('polyhub.internal', 'on', true);

  if p_action = 'approve' then
    update public.university_notifications
       set status = 'approved', is_official = true, verified_by = auth.uid(), verified_at = now(), admin_note = p_note
     where id = p_notification_id;
  else
    update public.university_notifications
       set status = 'rejected', admin_note = p_note
     where id = p_notification_id;
  end if;

  insert into public.moderation_logs (actor_id, action, target_type, target_id, details)
  values (auth.uid(), 'notification_' || p_action, 'notification', p_notification_id,
          jsonb_build_object('note', p_note));

  if v_notification.submitted_by is not null and v_notification.submitted_by <> auth.uid() then
    insert into public.user_notifications (user_id, type, title, body, link)
    values (v_notification.submitted_by, 'notification_' || p_action,
            case when p_action = 'approve' then 'Your notification was verified and published'
                 else 'Your notification was not published' end,
            coalesce(left(p_note, 300), left(v_notification.title, 120)),
            '/notifications/' || p_notification_id::text);
  end if;
end;
$$;

-- Hide / restore / delete community and library content.
create or replace function public.admin_moderate_content(
  p_target_type text,
  p_target_id uuid,
  p_action text,
  p_reason text default null
)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'forbidden';
  end if;
  if p_target_type not in (
    'chat_message', 'doubt_question', 'doubt_answer', 'video', 'notification',
    'material', 'paper', 'important_question'
  ) then
    raise exception 'invalid_target_type';
  end if;

  perform set_config('polyhub.internal', 'on', true);

  case p_target_type
    when 'chat_message' then
      if p_action = 'hide' then
        update public.chat_messages set is_hidden = true, hidden_reason = p_reason where id = p_target_id;
      elsif p_action = 'restore' then
        update public.chat_messages set is_hidden = false, hidden_reason = null where id = p_target_id;
      elsif p_action = 'delete' then
        delete from public.chat_messages where id = p_target_id;
      else
        raise exception 'invalid_action';
      end if;
    when 'doubt_question' then
      if p_action = 'hide' then
        update public.doubt_questions set is_hidden = true, hidden_reason = p_reason where id = p_target_id;
      elsif p_action = 'restore' then
        update public.doubt_questions set is_hidden = false, hidden_reason = null where id = p_target_id;
      elsif p_action = 'lock' then
        update public.doubt_questions set is_locked = true where id = p_target_id;
      elsif p_action = 'unlock' then
        update public.doubt_questions set is_locked = false where id = p_target_id;
      elsif p_action = 'delete' then
        delete from public.doubt_questions where id = p_target_id;
      else
        raise exception 'invalid_action';
      end if;
    when 'doubt_answer' then
      if p_action = 'hide' then
        update public.doubt_answers set is_hidden = true, hidden_reason = p_reason where id = p_target_id;
      elsif p_action = 'restore' then
        update public.doubt_answers set is_hidden = false, hidden_reason = null where id = p_target_id;
      elsif p_action = 'delete' then
        delete from public.doubt_answers where id = p_target_id;
      else
        raise exception 'invalid_action';
      end if;
    when 'video' then
      if p_action = 'hide' then
        update public.educational_videos set status = 'pending', admin_note = p_reason where id = p_target_id;
      elsif p_action = 'restore' then
        update public.educational_videos set status = 'approved', reviewed_by = auth.uid(), reviewed_at = now()
          where id = p_target_id;
      elsif p_action = 'delete' then
        delete from public.educational_videos where id = p_target_id;
      else
        raise exception 'invalid_action';
      end if;
    when 'notification' then
      if p_action = 'hide' then
        update public.university_notifications set status = 'pending', admin_note = p_reason where id = p_target_id;
      elsif p_action = 'restore' then
        update public.university_notifications
           set status = 'approved', is_official = true, verified_by = auth.uid(), verified_at = now()
         where id = p_target_id;
      elsif p_action = 'delete' then
        delete from public.university_notifications where id = p_target_id;
      else
        raise exception 'invalid_action';
      end if;
    when 'material' then
      if p_action = 'hide' then
        update public.study_materials set is_published = false where id = p_target_id;
      elsif p_action = 'restore' then
        update public.study_materials set is_published = true where id = p_target_id;
      elsif p_action = 'delete' then
        delete from public.study_materials where id = p_target_id;
      else
        raise exception 'invalid_action';
      end if;
    when 'paper' then
      if p_action = 'hide' then
        update public.previous_year_papers set is_published = false where id = p_target_id;
      elsif p_action = 'restore' then
        update public.previous_year_papers set is_published = true where id = p_target_id;
      elsif p_action = 'delete' then
        delete from public.previous_year_papers where id = p_target_id;
      else
        raise exception 'invalid_action';
      end if;
    when 'important_question' then
      if p_action = 'hide' then
        update public.important_questions set is_published = false where id = p_target_id;
      elsif p_action = 'restore' then
        update public.important_questions set is_published = true where id = p_target_id;
      elsif p_action = 'delete' then
        delete from public.important_questions where id = p_target_id;
      else
        raise exception 'invalid_action';
      end if;
  end case;

  if not found then
    raise exception 'content_not_found';
  end if;

  if p_action in ('hide', 'delete') then
    update public.reports
       set status = 'resolved', resolved_by = auth.uid(), resolved_at = now(),
           resolution_note = coalesce(p_reason, 'Content moderated')
     where target_type = p_target_type::public.report_target
       and target_id = p_target_id
       and status in ('open', 'in_review');
  end if;

  insert into public.moderation_logs (actor_id, action, target_type, target_id, details)
  values (auth.uid(), 'content_' || p_action, p_target_type, p_target_id, jsonb_build_object('reason', p_reason));
end;
$$;

create or replace function public.admin_resolve_report(
  p_report_id uuid,
  p_status text,
  p_note text default null,
  p_hide_content boolean default false
)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_report public.reports%rowtype;
begin
  if not public.is_admin() then
    raise exception 'forbidden';
  end if;
  if p_status not in ('in_review', 'resolved', 'dismissed') then
    raise exception 'invalid_status';
  end if;

  select * into v_report from public.reports where id = p_report_id;
  if not found then
    raise exception 'report_not_found';
  end if;

  perform set_config('polyhub.internal', 'on', true);

  update public.reports
     set status = p_status::public.report_status, resolved_by = auth.uid(), resolved_at = now(),
         resolution_note = p_note
   where id = p_report_id;

  insert into public.moderation_logs (actor_id, action, target_type, target_id, details)
  values (auth.uid(), 'report_' || p_status, v_report.target_type::text, v_report.target_id,
          jsonb_build_object('report_id', p_report_id, 'note', p_note));

  if p_hide_content then
    perform public.admin_moderate_content(
      v_report.target_type::text, v_report.target_id, 'hide', coalesce(p_note, 'Reported content')
    );
  end if;
end;
$$;

create or replace function public.admin_set_user_role(p_user_id uuid, p_role public.app_role)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_super_admin() then
    raise exception 'forbidden';
  end if;
  if p_user_id = auth.uid() and p_role <> 'super_admin' then
    raise exception 'cannot_demote_self';
  end if;
  if not exists (select 1 from public.profiles p where p.id = p_user_id) then
    raise exception 'user_not_found';
  end if;

  perform set_config('polyhub.internal', 'on', true);

  insert into public.user_roles (user_id, role, assigned_by, assigned_at)
  values (p_user_id, p_role, auth.uid(), now())
  on conflict (user_id) do update
    set role = excluded.role, assigned_by = excluded.assigned_by, assigned_at = now();

  insert into public.moderation_logs (actor_id, action, target_type, target_id, details)
  values (auth.uid(), 'user_role_changed', 'user', p_user_id, jsonb_build_object('role', p_role));
end;
$$;

create or replace function public.admin_set_user_suspended(
  p_user_id uuid,
  p_suspended boolean,
  p_reason text default null
)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'forbidden';
  end if;
  if p_user_id = auth.uid() then
    raise exception 'cannot_suspend_self';
  end if;
  if not public.is_super_admin() and exists (
    select 1 from public.user_roles r where r.user_id = p_user_id and r.role = 'super_admin'
  ) then
    raise exception 'forbidden';
  end if;

  perform set_config('polyhub.internal', 'on', true);

  update public.profiles set is_suspended = p_suspended where id = p_user_id;
  if not found then
    raise exception 'user_not_found';
  end if;

  insert into public.moderation_logs (actor_id, action, target_type, target_id, details)
  values (auth.uid(), case when p_suspended then 'user_suspended' else 'user_unsuspended' end,
          'user', p_user_id, jsonb_build_object('reason', p_reason));

  insert into public.user_notifications (user_id, type, title, body, link)
  values (p_user_id, case when p_suspended then 'account_suspended' else 'account_restored' end,
          case when p_suspended then 'Your account has been suspended' else 'Your account has been restored' end,
          left(p_reason, 300), '/dashboard?tab=settings');
end;
$$;

create or replace function public.admin_set_resource_published(
  p_kind text,
  p_id uuid,
  p_published boolean,
  p_reason text default null
)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'forbidden';
  end if;

  perform set_config('polyhub.internal', 'on', true);

  if p_kind = 'material' then
    update public.study_materials set is_published = p_published where id = p_id;
  elsif p_kind = 'paper' then
    update public.previous_year_papers set is_published = p_published where id = p_id;
  elsif p_kind = 'important_question' then
    update public.important_questions set is_published = p_published where id = p_id;
  else
    raise exception 'invalid_kind';
  end if;

  if not found then
    raise exception 'resource_not_found';
  end if;

  insert into public.moderation_logs (actor_id, action, target_type, target_id, details)
  values (auth.uid(), case when p_published then 'resource_published' else 'resource_unpublished' end,
          p_kind, p_id, jsonb_build_object('reason', p_reason));
end;
$$;

-- Called after the auth user has been deleted (Supabase Edge Function
-- admin-delete-user) so that the request survives as an audit record.
create or replace function public.admin_complete_deletion_request(
  p_request_id uuid,
  p_note text default null
)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_super_admin() then
    raise exception 'forbidden';
  end if;

  perform set_config('polyhub.internal', 'on', true);

  update public.account_deletion_requests
     set status = 'completed', processed_by = auth.uid(), processed_at = now(), admin_note = p_note
   where id = p_request_id and status = 'pending';

  if not found then
    raise exception 'request_not_found';
  end if;

  insert into public.moderation_logs (actor_id, action, target_type, target_id)
  values (auth.uid(), 'account_deletion_completed', 'account_deletion_request', p_request_id);
end;
$$;

create or replace function public.admin_dashboard_stats()
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'forbidden';
  end if;

  return jsonb_build_object(
    'users', (select count(*) from public.profiles),
    'suspended_users', (select count(*) from public.profiles where is_suspended),
    'materials', (select count(*) from public.study_materials where is_published),
    'papers', (select count(*) from public.previous_year_papers where is_published),
    'important_questions', (select count(*) from public.important_questions where is_published),
    'submissions_pending', (select count(*) from public.student_submissions where status in ('pending', 'reported')),
    'submissions_approved', (select count(*) from public.student_submissions where status = 'approved'),
    'submissions_rejected', (select count(*) from public.student_submissions where status = 'rejected'),
    'submissions_needs_correction', (select count(*) from public.student_submissions where status = 'needs_correction'),
    'videos_approved', (select count(*) from public.educational_videos where status = 'approved'),
    'videos_pending', (select count(*) from public.educational_videos where status = 'pending'),
    'notifications_published', (select count(*) from public.university_notifications where status = 'approved'),
    'notifications_pending', (select count(*) from public.university_notifications where status = 'pending'),
    'doubts', (select count(*) from public.doubt_questions where not is_hidden),
    'answers', (select count(*) from public.doubt_answers where not is_hidden),
    'chat_messages', (select count(*) from public.chat_messages where not is_hidden),
    'reports_open', (select count(*) from public.reports where status in ('open', 'in_review')),
    'downloads', (
      (select coalesce(sum(download_count), 0) from public.study_materials)
      + (select coalesce(sum(download_count), 0) from public.previous_year_papers)
      + (select coalesce(sum(download_count), 0) from public.important_questions)
    ),
    'page_views_7d', (select coalesce(sum(views), 0) from public.analytics_daily where day >= current_date - 6),
    'deletion_requests_pending', (select count(*) from public.account_deletion_requests where status = 'pending')
  );
end;
$$;

create or replace function public.admin_storage_usage()
returns table (bucket text, objects bigint, bytes bigint)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'forbidden';
  end if;

  return query
  select o.bucket_id::text,
         count(*)::bigint,
         coalesce(sum((o.metadata->>'size')::bigint), 0)::bigint
    from storage.objects o
   where o.bucket_id in ('submissions', 'materials')
   group by o.bucket_id
   order by o.bucket_id;
end;
$$;

-- ----------------------------------------------------------------- grants ----
revoke all on all functions in schema public from public, anon, authenticated;

grant execute on function
  public.is_username_available(text),
  public.record_download(text, uuid),
  public.track_page_view(text),
  public.global_search(text, integer),
  public.is_admin(),
  public.is_super_admin(),
  public.is_active_user(),
  public.current_app_role()
to anon, authenticated;

grant execute on function
  public.check_rate_limit(text, integer, integer),
  public.check_duplicate_hash(text),
  public.accept_doubt_answer(uuid),
  public.increment_doubt_view(uuid),
  public.mark_all_notifications_read(),
  public.request_account_deletion(text),
  public.cancel_account_deletion(),
  public.admin_approve_submission(uuid, jsonb, text),
  public.admin_review_submission(uuid, text, text),
  public.admin_review_video(uuid, text, text),
  public.admin_review_notification(uuid, text, text),
  public.admin_moderate_content(text, uuid, text, text),
  public.admin_resolve_report(uuid, text, text, boolean),
  public.admin_set_user_role(uuid, public.app_role),
  public.admin_set_user_suspended(uuid, boolean, text),
  public.admin_set_resource_published(text, uuid, boolean, text),
  public.admin_complete_deletion_request(uuid, text),
  public.admin_dashboard_stats(),
  public.admin_storage_usage()
to authenticated;
