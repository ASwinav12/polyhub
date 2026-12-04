-- ============================================================================
-- PolyHub 0007: fix the exam-year extraction in admin_approve_submission()
--
-- 0005 used the capturing group '(19|20)\d{2}', so regexp_match()[1] returned
-- only "19" or "20" and every approved question paper fell back to the current
-- year. The non-capturing group below returns the full four-digit year.
-- ============================================================================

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
      -- Non-capturing group: the whole four-digit year must be captured.
      v_exam_year := (regexp_match(
        coalesce(v_exam_session, '') || ' ' || coalesce(v_academic_year, ''), '(?:19|20)\d{2}'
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
