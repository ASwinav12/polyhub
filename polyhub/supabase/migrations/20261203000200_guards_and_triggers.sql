-- ============================================================================
-- PolyHub 0002: guards, rate limiting and automatic triggers
-- ============================================================================

-- Functions marked "internal" are only reachable from other SECURITY DEFINER
-- functions in this schema. They set a transaction-local flag so that the
-- table triggers below can tell an RPC-driven change from a direct client write.
create or replace function public.is_internal()
returns boolean
language sql stable set search_path = ''
as $$
  select coalesce(current_setting('polyhub.internal', true), '') = 'on';
$$;

-- --------------------------------------------------------- rate limiting ----
create or replace function public.check_rate_limit(
  p_action text,
  p_limit integer,
  p_window_seconds integer
)
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_key text;
  v_count integer;
begin
  if v_uid is null then
    return false;
  end if;
  if p_limit <= 0 or p_window_seconds <= 0 then
    raise exception 'invalid_rate_limit_config';
  end if;

  v_key := v_uid::text || ':' || p_action;

  insert into public.rate_limits (key, window_start, count)
  values (v_key, now(), 1)
  on conflict (key) do update
    set count = case
          when public.rate_limits.window_start <= now() - make_interval(secs => p_window_seconds) then 1
          else public.rate_limits.count + 1
        end,
        window_start = case
          when public.rate_limits.window_start <= now() - make_interval(secs => p_window_seconds) then now()
          else public.rate_limits.window_start
        end
  returning public.rate_limits.count into v_count;

  return v_count <= p_limit;
end;
$$;

create or replace function public.assert_rate_limit(
  p_action text,
  p_limit integer,
  p_window_seconds integer
)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not public.check_rate_limit(p_action, p_limit, p_window_seconds) then
    raise exception 'rate_limit_exceeded' using
      errcode = 'P0001',
      hint = 'You are doing that too often. Please wait a while and try again.';
  end if;
end;
$$;

-- ------------------------------------------------------ submission guards ----
create or replace function public.tg_submission_before_insert()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'authentication_required';
  end if;
  if not public.is_active_user() then
    raise exception 'account_suspended';
  end if;

  -- A new submission is always private and pending.
  new.status := 'pending';
  new.reviewed_by := null;
  new.reviewed_at := null;
  new.admin_note := null;
  new.published_kind := null;
  new.published_id := null;

  -- The private file must live at <user_id>/<submission_id>.pdf
  if new.file_path is not null
     and new.file_path <> (auth.uid()::text || '/' || new.id::text || '.pdf') then
    raise exception 'invalid_file_path';
  end if;

  if new.file_hash is not null and exists (
    select 1 from public.student_submissions s
    where s.user_id = new.user_id
      and s.file_hash = new.file_hash
      and s.status <> 'rejected'
  ) then
    raise exception 'duplicate_submission' using
      errcode = 'P0001',
      hint = 'You have already submitted this exact file.';
  end if;

  perform public.assert_rate_limit('submission', 10, 3600);
  return new;
end;
$$;

create trigger submissions_before_insert
  before insert on public.student_submissions
  for each row execute function public.tg_submission_before_insert();

create or replace function public.tg_submission_before_update()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if public.is_internal() or public.is_admin() then
    -- Approval must go through admin_approve_submission() so that the
    -- published record, audit log and notification are created together.
    if new.status = 'approved' and old.status <> 'approved' and not public.is_internal() then
      raise exception 'use_admin_approve_submission';
    end if;
    return new;
  end if;

  if auth.uid() is null or auth.uid() <> old.user_id then
    raise exception 'forbidden';
  end if;
  if old.status not in ('pending', 'needs_correction') then
    raise exception 'submission_locked';
  end if;
  if new.status not in ('pending', 'needs_correction') then
    raise exception 'invalid_status_change';
  end if;
  if new.user_id <> old.user_id
     or new.reviewed_by is distinct from old.reviewed_by
     or new.reviewed_at is distinct from old.reviewed_at
     or new.admin_note is distinct from old.admin_note
     or new.published_kind is distinct from old.published_kind
     or new.published_id is distinct from old.published_id then
    raise exception 'forbidden_field_change';
  end if;
  if new.file_path is distinct from old.file_path and new.file_path is not null
     and new.file_path <> (auth.uid()::text || '/' || new.id::text || '.pdf') then
    raise exception 'invalid_file_path';
  end if;
  return new;
end;
$$;

create trigger submissions_before_update
  before update on public.student_submissions
  for each row execute function public.tg_submission_before_update();

create or replace function public.tg_submission_after_delete()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.moderation_logs (actor_id, action, target_type, target_id, details)
  values (auth.uid(), 'submission_deleted', 'submission', old.id,
          jsonb_build_object('status', old.status, 'by_admin', public.is_admin()));
  return old;
end;
$$;

create trigger submissions_after_delete
  after delete on public.student_submissions
  for each row execute function public.tg_submission_after_delete();

-- ------------------------------------------------------------ video guards ----
create or replace function public.tg_video_before_insert()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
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

create trigger videos_before_insert
  before insert on public.educational_videos
  for each row execute function public.tg_video_before_insert();

create or replace function public.tg_video_before_update()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if public.is_internal() or public.is_admin() then
    return new;
  end if;
  if auth.uid() is null or auth.uid() <> old.submitted_by then
    raise exception 'forbidden';
  end if;
  if old.status <> 'pending' then
    raise exception 'video_locked';
  end if;
  if new.status <> 'pending'
     or new.reviewed_by is distinct from old.reviewed_by
     or new.reviewed_at is distinct from old.reviewed_at
     or new.admin_note is distinct from old.admin_note
     or new.submitted_by <> old.submitted_by then
    raise exception 'forbidden_field_change';
  end if;
  return new;
end;
$$;

create trigger videos_before_update
  before update on public.educational_videos
  for each row execute function public.tg_video_before_update();

create or replace function public.tg_playlist_before_insert()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_active_user() then
    raise exception 'account_suspended';
  end if;
  new.created_by := auth.uid();
  if new.is_public and not public.is_admin() then
    new.is_public := false;
  end if;
  perform public.assert_rate_limit('playlist', 20, 3600);
  return new;
end;
$$;

create trigger playlists_before_insert
  before insert on public.video_playlists
  for each row execute function public.tg_playlist_before_insert();

-- ---------------------------------------------- university notifications ----
create or replace function public.tg_notification_before_insert()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if public.is_admin() then
    -- Administrators may publish verified official notifications directly.
    if new.status = 'approved' then
      new.is_official := true;
      new.verified_by := coalesce(new.verified_by, auth.uid());
      new.verified_at := coalesce(new.verified_at, now());
    end if;
    return new;
  end if;

  if not public.is_active_user() then
    raise exception 'account_suspended';
  end if;
  -- Community submissions are never official and never published directly.
  new.status := 'pending';
  new.is_official := false;
  new.verified_by := null;
  new.verified_at := null;
  new.submitted_by := auth.uid();
  perform public.assert_rate_limit('notification', 5, 3600);
  return new;
end;
$$;

create trigger notifications_before_insert
  before insert on public.university_notifications
  for each row execute function public.tg_notification_before_insert();

create or replace function public.tg_notification_before_update()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if public.is_internal() or public.is_admin() then
    return new;
  end if;
  if auth.uid() is null or auth.uid() is distinct from old.submitted_by then
    raise exception 'forbidden';
  end if;
  if old.status <> 'pending' then
    raise exception 'notification_locked';
  end if;
  if new.status <> 'pending'
     or new.is_official <> old.is_official
     or new.verified_by is distinct from old.verified_by
     or new.verified_at is distinct from old.verified_at
     or new.admin_note is distinct from old.admin_note
     or new.submitted_by is distinct from old.submitted_by then
    raise exception 'forbidden_field_change';
  end if;
  return new;
end;
$$;

create trigger notifications_before_update
  before update on public.university_notifications
  for each row execute function public.tg_notification_before_update();

-- -------------------------------------------------------------- bookmarks ----
create or replace function public.tg_bookmark_before_insert()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.material_id is not null and not exists (
    select 1 from public.study_materials m
    where m.id = new.material_id and (m.is_published or public.is_admin())
  ) then
    raise exception 'bookmark_target_not_found';
  elsif new.paper_id is not null and not exists (
    select 1 from public.previous_year_papers p
    where p.id = new.paper_id and (p.is_published or public.is_admin())
  ) then
    raise exception 'bookmark_target_not_found';
  elsif new.important_question_id is not null and not exists (
    select 1 from public.important_questions q
    where q.id = new.important_question_id and (q.is_published or public.is_admin())
  ) then
    raise exception 'bookmark_target_not_found';
  elsif new.video_id is not null and not exists (
    select 1 from public.educational_videos v
    where v.id = new.video_id
      and (v.status = 'approved' or v.submitted_by = auth.uid() or public.is_admin())
  ) then
    raise exception 'bookmark_target_not_found';
  end if;
  return new;
end;
$$;

create trigger bookmarks_before_insert
  before insert on public.bookmarks
  for each row execute function public.tg_bookmark_before_insert();

create or replace function public.tg_download_after_insert()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.material_id is not null then
    update public.study_materials set download_count = download_count + 1 where id = new.material_id;
  elsif new.paper_id is not null then
    update public.previous_year_papers set download_count = download_count + 1 where id = new.paper_id;
  elsif new.important_question_id is not null then
    update public.important_questions set download_count = download_count + 1 where id = new.important_question_id;
  end if;
  return new;
end;
$$;

create trigger downloads_after_insert
  after insert on public.download_records
  for each row execute function public.tg_download_after_insert();

-- ------------------------------------------------------------------ chat ----
create or replace function public.tg_chat_before_insert()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_is_new boolean;
begin
  if not public.is_active_user() then
    raise exception 'account_suspended';
  end if;
  if not exists (
    select 1 from public.discussion_groups g where g.id = new.group_id and g.is_active
  ) then
    raise exception 'group_unavailable';
  end if;

  new.content := btrim(new.content);
  if char_length(new.content) < 1 then
    raise exception 'empty_message';
  end if;

  -- Spam protection: at most two links per message, and no links at all from
  -- accounts created in the last 24 hours.
  if (char_length(new.content) - char_length(replace(lower(new.content), 'http', ''))) / 4 > 2 then
    raise exception 'too_many_links' using hint = 'Messages may contain at most two links.';
  end if;
  if position('http' in lower(new.content)) > 0 then
    select coalesce(p.created_at > now() - interval '1 day', true)
      into v_is_new from public.profiles p where p.id = new.user_id;
    if v_is_new then
      raise exception 'links_require_established_account' using
        hint = 'New accounts cannot post links during their first day.';
    end if;
  end if;

  perform public.assert_rate_limit('chat_message', 12, 60);

  if exists (
    select 1 from public.chat_messages m
    where m.user_id = new.user_id
      and m.group_id = new.group_id
      and m.content = new.content
      and m.created_at > now() - interval '20 seconds'
  ) then
    raise exception 'duplicate_message';
  end if;

  return new;
end;
$$;

create trigger chat_before_insert
  before insert on public.chat_messages
  for each row execute function public.tg_chat_before_insert();

-- ------------------------------------------------------------ doubt forum ----
create or replace function public.tg_question_before_insert()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_active_user() then
    raise exception 'account_suspended';
  end if;
  new.is_resolved := false;
  new.accepted_answer_id := null;
  new.is_locked := false;
  new.is_hidden := false;
  new.hidden_reason := null;
  new.view_count := 0;
  new.title := btrim(new.title);
  new.body := btrim(new.body);
  perform public.assert_rate_limit('doubt_question', 6, 3600);
  return new;
end;
$$;

create trigger doubts_before_insert
  before insert on public.doubt_questions
  for each row execute function public.tg_question_before_insert();

create or replace function public.tg_question_before_update()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if public.is_internal() or public.is_admin() then
    return new;
  end if;
  if auth.uid() is null or auth.uid() <> old.user_id then
    raise exception 'forbidden';
  end if;
  if old.is_locked or old.is_hidden then
    raise exception 'question_locked';
  end if;
  if new.user_id <> old.user_id
     or new.is_resolved <> old.is_resolved
     or new.accepted_answer_id is distinct from old.accepted_answer_id
     or new.is_locked <> old.is_locked
     or new.is_hidden <> old.is_hidden
     or new.hidden_reason is distinct from old.hidden_reason
     or new.view_count <> old.view_count then
    raise exception 'forbidden_field_change';
  end if;
  new.title := btrim(new.title);
  new.body := btrim(new.body);
  return new;
end;
$$;

create trigger doubts_before_update
  before update on public.doubt_questions
  for each row execute function public.tg_question_before_update();

create or replace function public.tg_answer_before_insert()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_active_user() then
    raise exception 'account_suspended';
  end if;
  if not exists (
    select 1 from public.doubt_questions q
    where q.id = new.question_id and not q.is_locked and not q.is_hidden
  ) then
    raise exception 'question_closed';
  end if;
  new.is_accepted := false;
  new.is_hidden := false;
  new.hidden_reason := null;
  new.body := btrim(new.body);
  perform public.assert_rate_limit('doubt_answer', 30, 3600);
  return new;
end;
$$;

create trigger answers_before_insert
  before insert on public.doubt_answers
  for each row execute function public.tg_answer_before_insert();

create or replace function public.tg_answer_before_update()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if public.is_internal() or public.is_admin() then
    return new;
  end if;
  if auth.uid() is null or auth.uid() <> old.user_id then
    raise exception 'forbidden';
  end if;
  if old.is_accepted or old.is_hidden then
    raise exception 'answer_locked';
  end if;
  if new.user_id <> old.user_id
     or new.question_id <> old.question_id
     or new.is_accepted <> old.is_accepted
     or new.is_hidden <> old.is_hidden
     or new.hidden_reason is distinct from old.hidden_reason then
    raise exception 'forbidden_field_change';
  end if;
  if exists (select 1 from public.doubt_questions q where q.id = old.question_id and q.is_locked) then
    raise exception 'question_closed';
  end if;
  new.body := btrim(new.body);
  return new;
end;
$$;

create trigger answers_before_update
  before update on public.doubt_answers
  for each row execute function public.tg_answer_before_update();

create or replace function public.tg_answer_after_insert()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_author uuid;
  v_title text;
begin
  select q.user_id, q.title into v_author, v_title
    from public.doubt_questions q where q.id = new.question_id;
  if v_author is not null and v_author <> new.user_id then
    insert into public.user_notifications (user_id, type, title, body, link)
    values (v_author, 'new_answer', 'New answer to your doubt',
            left(v_title, 120), '/doubts/' || new.question_id::text);
  end if;
  return new;
end;
$$;

create trigger answers_after_insert
  after insert on public.doubt_answers
  for each row execute function public.tg_answer_after_insert();

-- ---------------------------------------------------------------- reports ----
create or replace function public.tg_report_before_insert()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_owner uuid;
begin
  if not public.is_active_user() then
    raise exception 'account_suspended';
  end if;
  perform public.assert_rate_limit('report', 20, 3600);

  case new.target_type
    when 'chat_message' then
      select user_id into v_owner from public.chat_messages where id = new.target_id;
    when 'doubt_question' then
      select user_id into v_owner from public.doubt_questions where id = new.target_id;
    when 'doubt_answer' then
      select user_id into v_owner from public.doubt_answers where id = new.target_id;
    when 'material' then
      select contributor_id into v_owner from public.study_materials where id = new.target_id;
    when 'paper' then
      select contributor_id into v_owner from public.previous_year_papers where id = new.target_id;
    when 'important_question' then
      select contributor_id into v_owner from public.important_questions where id = new.target_id;
    when 'video' then
      select submitted_by into v_owner from public.educational_videos where id = new.target_id;
    when 'notification' then
      select submitted_by into v_owner from public.university_notifications where id = new.target_id;
    when 'user' then
      select id into v_owner from public.profiles where id = new.target_id;
    else
      raise exception 'invalid_target_type';
  end case;

  if v_owner is null then
    raise exception 'report_target_not_found';
  end if;
  if v_owner = new.reporter_id then
    raise exception 'cannot_report_own_content';
  end if;
  return new;
end;
$$;

create trigger reports_before_insert
  before insert on public.reports
  for each row execute function public.tg_report_before_insert();

-- Content that receives several independent reports is hidden automatically
-- until a moderator reviews it.
create or replace function public.tg_report_after_insert()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_count integer;
begin
  select count(*) into v_count
    from public.reports r
   where r.target_type = new.target_type
     and r.target_id = new.target_id
     and r.status in ('open', 'in_review');

  if v_count < 3 then
    return new;
  end if;

  case new.target_type
    when 'chat_message' then
      update public.chat_messages set is_hidden = true, hidden_reason = 'auto_hidden_by_reports'
        where id = new.target_id and not is_hidden;
    when 'doubt_question' then
      update public.doubt_questions set is_hidden = true, hidden_reason = 'auto_hidden_by_reports'
        where id = new.target_id and not is_hidden;
    when 'doubt_answer' then
      update public.doubt_answers set is_hidden = true, hidden_reason = 'auto_hidden_by_reports'
        where id = new.target_id and not is_hidden;
    when 'video' then
      update public.educational_videos set status = 'pending', admin_note = 'auto_flagged_by_reports'
        where id = new.target_id and status = 'approved';
    when 'notification' then
      update public.university_notifications set status = 'pending', admin_note = 'auto_flagged_by_reports'
        where id = new.target_id and status = 'approved';
    else
      null;
  end case;

  insert into public.moderation_logs (actor_id, action, target_type, target_id, details)
  values (null, 'auto_hidden_by_reports', new.target_type::text, new.target_id,
          jsonb_build_object('report_count', v_count));
  return new;
end;
$$;

create trigger reports_after_insert
  after insert on public.reports
  for each row execute function public.tg_report_after_insert();

-- ------------------------------------------------- generic admin audit log ----
-- Logs direct administrator edits to moderated tables. RPCs set the internal
-- flag and write their own, more descriptive audit entries instead.
create or replace function public.tg_log_admin_change()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
begin
  if v_actor is not null and not public.is_internal() and public.is_admin() then
    insert into public.moderation_logs (actor_id, action, target_type, target_id, details)
    values (
      v_actor,
      tg_table_name || '_' || lower(tg_op),
      tg_table_name,
      case when tg_op = 'DELETE' then old.id else new.id end,
      case
        when tg_op = 'UPDATE' then (
          select coalesce(jsonb_agg(k), '[]'::jsonb)
            from jsonb_object_keys(to_jsonb(new)) k
           where to_jsonb(new) -> k is distinct from to_jsonb(old) -> k
        )
        else '{}'::jsonb
      end
    );
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

create trigger chat_log_admin_change after update or delete on public.chat_messages
  for each row execute function public.tg_log_admin_change();
create trigger doubts_log_admin_change after update or delete on public.doubt_questions
  for each row execute function public.tg_log_admin_change();
create trigger answers_log_admin_change after update or delete on public.doubt_answers
  for each row execute function public.tg_log_admin_change();
create trigger groups_log_admin_change after update or delete on public.discussion_groups
  for each row execute function public.tg_log_admin_change();
create trigger playlists_log_admin_change after update or delete on public.video_playlists
  for each row execute function public.tg_log_admin_change();
create trigger subjects_log_admin_change after update or delete on public.subjects
  for each row execute function public.tg_log_admin_change();
create trigger courses_log_admin_change after update or delete on public.courses
  for each row execute function public.tg_log_admin_change();
create trigger branches_log_admin_change after update or delete on public.branches
  for each row execute function public.tg_log_admin_change();
create trigger semesters_log_admin_change after update or delete on public.semesters
  for each row execute function public.tg_log_admin_change();
create trigger institutions_log_admin_change after update or delete on public.institutions
  for each row execute function public.tg_log_admin_change();
create trigger settings_log_admin_change after update or delete on public.app_settings
  for each row execute function public.tg_log_admin_change();
