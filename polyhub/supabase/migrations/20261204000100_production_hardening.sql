-- ============================================================================
-- PolyHub 0010: production hardening
--
-- 1. increment_doubt_view() never worked for students. The counter update
--    fired the doubt-question guard trigger, which rejects every change to
--    view_count that does not come from an internal RPC ("forbidden" for
--    other students, "forbidden_field_change" for the author). The function
--    now marks the transaction as internal, ignores the author's own views
--    and is rate limited.
-- 2. Administrators can publish a video directly. The insert trigger forced
--    every new video to "pending", including an administrator's own.
-- 3. Direct administrator edits to library content, videos and notifications
--    are written to the moderation log, like every other administrator action.
-- 4. Library rows are validated on every write: the semester, branch and
--    subject must belong to the selected course, and the subject code is
--    derived from the subject.
-- ============================================================================

-- ------------------------------------------------------- doubt view count ----
create or replace function public.increment_doubt_view(p_question_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_author uuid;
begin
  if auth.uid() is null then
    return;
  end if;

  select q.user_id into v_author
    from public.doubt_questions q
   where q.id = p_question_id and not q.is_hidden;
  if not found or v_author = auth.uid() then
    return;
  end if;

  perform public.assert_rate_limit('doubt_view', 120, 3600);
  perform set_config('polyhub.internal', 'on', true);

  update public.doubt_questions set view_count = view_count + 1 where id = p_question_id;
end;
$$;

-- ------------------------------------------------------------ video insert ----
create or replace function public.tg_video_before_insert()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if public.is_admin() then
    -- Administrators may publish a video they have checked themselves.
    new.submitted_by := coalesce(new.submitted_by, auth.uid());
    if new.status = 'approved' then
      new.reviewed_by := coalesce(new.reviewed_by, auth.uid());
      new.reviewed_at := coalesce(new.reviewed_at, now());
    end if;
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
        when tg_op = 'INSERT' and to_jsonb(new) ? 'title' then
          jsonb_build_object('title', to_jsonb(new) -> 'title')
        else '{}'::jsonb
      end
    );
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

create trigger materials_log_admin_change after insert or update or delete on public.study_materials
  for each row execute function public.tg_log_admin_change();
create trigger papers_log_admin_change after insert or update or delete on public.previous_year_papers
  for each row execute function public.tg_log_admin_change();
create trigger iq_log_admin_change after insert or update or delete on public.important_questions
  for each row execute function public.tg_log_admin_change();
create trigger videos_log_admin_change after insert or update or delete on public.educational_videos
  for each row execute function public.tg_log_admin_change();
create trigger notifications_log_admin_change after insert or update or delete on public.university_notifications
  for each row execute function public.tg_log_admin_change();

-- ------------------------------------------------- library row validation ----
create or replace function public.tg_resource_before_write()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_code text;
begin
  new.title := btrim(new.title);

  if not exists (
    select 1 from public.semesters s where s.id = new.semester_id and s.course_id = new.course_id
  ) then
    raise exception 'semester_course_mismatch';
  end if;

  if new.branch_id is not null and not exists (
    select 1 from public.branches b where b.id = new.branch_id and b.course_id = new.course_id
  ) then
    raise exception 'branch_course_mismatch';
  end if;

  if new.subject_id is not null then
    select s.code into v_code
      from public.subjects s
     where s.id = new.subject_id
       and s.semester_id = new.semester_id
       and s.course_id = new.course_id
       and (s.branch_id is null or new.branch_id is null or s.branch_id = new.branch_id);
    if not found then
      raise exception 'subject_mismatch';
    end if;
    new.subject_code := v_code;
  end if;

  return new;
end;
$$;

create trigger materials_before_write before insert or update on public.study_materials
  for each row execute function public.tg_resource_before_write();
create trigger papers_before_write before insert or update on public.previous_year_papers
  for each row execute function public.tg_resource_before_write();
create trigger iq_before_write before insert or update on public.important_questions
  for each row execute function public.tg_resource_before_write();

create or replace function public.tg_video_before_write()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  new.title := btrim(new.title);

  if not exists (
    select 1 from public.semesters s where s.id = new.semester_id and s.course_id = new.course_id
  ) then
    raise exception 'semester_course_mismatch';
  end if;

  if new.branch_id is not null and not exists (
    select 1 from public.branches b where b.id = new.branch_id and b.course_id = new.course_id
  ) then
    raise exception 'branch_course_mismatch';
  end if;

  if new.subject_id is not null and not exists (
    select 1 from public.subjects s
     where s.id = new.subject_id
       and s.semester_id = new.semester_id
       and s.course_id = new.course_id
       and (s.branch_id is null or new.branch_id is null or s.branch_id = new.branch_id)
  ) then
    raise exception 'subject_mismatch';
  end if;

  return new;
end;
$$;

create trigger videos_before_write before insert or update on public.educational_videos
  for each row execute function public.tg_video_before_write();
