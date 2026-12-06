-- ============================================================================
-- PolyHub 0018b: exact branch scopes for multi-branch shared courses (2–4 branches)
--
-- Revision 2021 (2021, 2029, 2031, 2039, 5001, 6031D) and Revision 2026
-- (2001A, 2001B, 2002A, 2002B, 2009A, 2009B) publish one official PDF for a
-- subset of branches. `branch_id IS NULL` alone means ALL branches in PolyHub;
-- `applicable_branch_ids` narrows a shared subject/resource to the exact
-- branches that study it (NULL = unrestricted). No cross-branch leakage and no
-- forced branch_ambiguous quarantine for verified multi-branch PDFs.
-- ============================================================================

do $$
declare
  t text;
begin
  foreach t in array array[
    'subjects', 'study_materials', 'previous_year_papers', 'important_questions', 'student_submissions'
  ] loop
    execute format('alter table public.%I add column if not exists applicable_branch_ids uuid[]', t);
    if not exists (
      select 1 from pg_constraint c
      join pg_class r on r.oid = c.conrelid
      where r.relnamespace = 'public'::regnamespace and r.relname = t and c.conname = t || '_applicable_branches_check'
    ) then
      execute format(
        'alter table public.%I add constraint %I check (applicable_branch_ids is null or (branch_id is null and cardinality(applicable_branch_ids) >= 2))',
        t, t || '_applicable_branches_check'
      );
    end if;
  end loop;
end;
$$;

create index if not exists subjects_applicable_branches_gin on public.subjects using gin (applicable_branch_ids) where applicable_branch_ids is not null;
create index if not exists materials_applicable_branches_gin on public.study_materials using gin (applicable_branch_ids) where applicable_branch_ids is not null;
create index if not exists papers_applicable_branches_gin on public.previous_year_papers using gin (applicable_branch_ids) where applicable_branch_ids is not null;
create index if not exists iq_applicable_branches_gin on public.important_questions using gin (applicable_branch_ids) where applicable_branch_ids is not null;

create or replace function public.resource_ingestion_commit(
  p_items jsonb,
  p_run jsonb,
  p_sync_secret text default null
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_is_admin boolean := public.is_admin();
  v_mode text := 'auto_publish';
  v_trigger text := 'admin';
  v_started timestamptz := now();
  v_item jsonb;
  v_cand jsonb;
  v_res jsonb;
  v_outcome text;
  v_source text;
  v_url text;
  v_index_url text;
  v_official_url text;
  v_cand_revision text;
  v_revision text;
  v_hash text;
  v_size bigint;
  v_reason text;
  v_kind text;
  v_material_type public.material_type;
  v_title text;
  v_description text;
  v_course uuid;
  v_branch uuid;
  v_semester uuid;
  v_subject uuid;
  v_subject_code text;
  v_subject_branches uuid[];
  v_applicable_branches uuid[];
  v_academic_year text;
  v_exam_session text;
  v_exam_year smallint;
  v_exam_type text;
  v_page_count integer;
  v_dedup_key text;
  v_bucket text;
  v_path text;
  v_existing_id uuid;
  v_existing_kind text;
  v_existing_revision text;
  v_resource_id uuid;
  v_submission_id uuid;
  v_institution text;
  v_run_source text;
  v_run_revision text;
  v_results jsonb := '[]'::jsonb;
  v_inserted integer := 0;
  v_queued integer := 0;
  v_duplicate integer := 0;
  v_quarantined integer := 0;
  v_excluded integer := 0;
  v_failed integer := 0;
  v_remaining integer := 0;
  v_run_id uuid;
  v_run_status text;
begin
  if v_is_admin then
    v_trigger := case
      when coalesce(p_run ->> 'trigger_source', '') in ('external', 'cli') then p_run ->> 'trigger_source'
      else 'admin'
    end;
  elsif public.notification_sync_secret_matches(p_sync_secret) then
    if jsonb_array_length(coalesce(p_items, '[]'::jsonb)) > 0 then
      raise exception 'admin_session_required';
    end if;
    v_trigger := case when coalesce(p_run ->> 'trigger_source', '') = 'external' then 'external' else 'cron' end;
  else
    raise exception 'forbidden';
  end if;

  if not pg_try_advisory_xact_lock(hashtext('polyhub:resource_ingestion')) then
    return jsonb_build_object('status', 'locked', 'reason', 'ingestion_in_progress');
  end if;

  perform set_config('polyhub.internal', 'on', true);
  v_run_source := nullif(left(coalesce(p_run ->> 'source_filter', ''), 60), '');
  v_run_revision := nullif(left(coalesce(p_run ->> 'revision_filter', ''), 10), '');

  select case when s.value = '"review"'::jsonb then 'review' else 'auto_publish' end
    into v_mode
    from public.app_settings s
   where s.key = 'ingestion.mode';
  v_mode := coalesce(v_mode, 'auto_publish');

  if coalesce(p_run ->> 'started_at', '') <> '' then
    begin
      v_started := least(now(), greatest(now() - interval '10 minutes', (p_run ->> 'started_at')::timestamptz));
    exception when others then
      v_started := now();
    end;
  end if;

  if p_items is not null and jsonb_typeof(p_items) <> 'array' then
    raise exception 'invalid_payload';
  end if;
  if jsonb_array_length(coalesce(p_items, '[]'::jsonb)) > 20 then
    raise exception 'invalid_payload';
  end if;

  for v_item in select value from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) loop
    v_cand := v_item -> 'candidate';
    v_res := v_item -> 'resource';
    v_outcome := v_item ->> 'outcome';
    v_source := v_cand ->> 'source';
    v_url := nullif(btrim(v_cand ->> 'sourceUrl'), '');
    v_index_url := nullif(btrim(v_cand ->> 'indexUrl'), '');
    v_official_url := coalesce(nullif(btrim(v_res ->> 'officialSourceUrl'), ''), nullif(btrim(v_cand ->> 'officialSourceUrl'), ''));
    v_cand_revision := coalesce(
      nullif(btrim(v_cand ->> 'revision'), ''),
      nullif(btrim(v_cand -> 'hint' ->> 'revision'), ''),
      '2021'
    );
    v_revision := coalesce(nullif(btrim(v_res ->> 'revision'), ''), v_cand_revision);
    v_hash := nullif(lower(v_item ->> 'fileHash'), '');
    v_size := nullif(v_item ->> 'fileSize', '')::bigint;
    v_reason := nullif(left(coalesce(v_item ->> 'reason', ''), 500), '');
    v_dedup_key := nullif(v_res ->> 'dedupKey', '');
    v_existing_id := null;
    v_existing_kind := null;
    v_existing_revision := null;
    v_resource_id := null;
    v_submission_id := null;
    v_subject_branches := null;
    v_applicable_branches := null;

    if v_url is null or v_source not in ('nss_pandalam', 'wptc_kayamkulam', 'polypmna_notes', 'sitttr_official')
       or not public.ingestion_url_allowed(v_url)
       or not exists (select 1 from public.revision_schemes r where r.code = v_revision)
       or v_revision <> v_cand_revision
       or (v_official_url is not null and not public.sitttr_official_url_allowed(v_official_url)) then
      v_failed := v_failed + 1;
      continue;
    end if;

    v_institution := case v_source
      when 'nss_pandalam' then 'NSS Polytechnic, Pandalam'
      when 'wptc_kayamkulam' then 'WPTC Kayamkulam'
      when 'sitttr_official' then 'SITTTR Kalamassery (DTE / SBTE Kerala)'
      else 'POLY PMNA Study Hub'
    end;

    -- Exclusions win over every other state (URL, hash or metadata key).
    if exists (
      select 1 from public.resource_ingestion_exclusions x
      where (v_url is not null and x.source_url = v_url)
         or (v_hash is not null and x.file_hash = v_hash)
         or (v_dedup_key is not null and x.dedup_key = v_dedup_key)
    ) then
      v_excluded := v_excluded + 1;
      update public.resource_ingestion_items
         set status = 'excluded', reason = coalesce(v_reason, 'Excluded by administrator'),
             revision = v_revision, official_source_url = coalesce(official_source_url, v_official_url),
             file_hash = coalesce(file_hash, v_hash), updated_at = now()
       where source_url = v_url;
      v_results := v_results || jsonb_build_array(jsonb_build_object('source_url', v_url, 'outcome', 'excluded'));
      continue;
    end if;

    if v_outcome in ('quarantined', 'failed') then
      if v_outcome = 'quarantined' then
        v_quarantined := v_quarantined + 1;
      else
        v_failed := v_failed + 1;
      end if;
      update public.resource_ingestion_items
         set status = v_outcome,
             reason = v_reason,
             revision = v_revision,
             official_source_url = coalesce(official_source_url, v_official_url),
             subject_code = coalesce(nullif(v_res ->> 'subjectCode', ''), nullif(v_cand -> 'hint' ->> 'subjectCode', ''), subject_code),
             title = coalesce(nullif(v_res ->> 'title', ''), title),
             file_hash = coalesce(v_hash, file_hash),
             file_name = coalesce(nullif(v_cand ->> 'fileName', ''), file_name),
             attempts = attempts + 1,
             last_attempt_at = now(),
             updated_at = now()
       where source_url = v_url;
      if not found then
        insert into public.resource_ingestion_items (
          ingestion_source, revision, official_source_url, source_url, source_index_url, source_label, file_name, hint,
          status, reason, subject_code, file_hash, attempts, last_attempt_at
        ) values (
          v_source, v_revision, v_official_url, v_url, v_index_url, left(coalesce(v_cand ->> 'sourceLabel', ''), 240),
          left(coalesce(v_cand ->> 'fileName', ''), 240), coalesce(v_cand -> 'hint', '{}'::jsonb),
          v_outcome, v_reason, nullif(v_cand -> 'hint' ->> 'subjectCode', ''), v_hash, 1, now()
        );
      end if;
      v_results := v_results || jsonb_build_array(jsonb_build_object('source_url', v_url, 'outcome', v_outcome, 'reason', v_reason));
      continue;
    end if;

    if v_outcome = 'duplicate' then
      v_duplicate := v_duplicate + 1;
      update public.resource_ingestion_items
         set status = 'duplicate', reason = coalesce(v_reason, 'Duplicate'),
             revision = v_revision, official_source_url = coalesce(official_source_url, v_official_url),
             file_hash = coalesce(v_hash, file_hash), dedup_key = coalesce(v_dedup_key, dedup_key),
             attempts = attempts + 1, last_attempt_at = now(), updated_at = now()
       where source_url = v_url;
      v_results := v_results || jsonb_build_array(jsonb_build_object('source_url', v_url, 'outcome', 'duplicate'));
      continue;
    end if;

    if v_outcome <> 'ready' or v_res is null or jsonb_typeof(v_res) <> 'object' then
      v_failed := v_failed + 1;
      continue;
    end if;

    -- Validate academic + file fields before touching catalog tables.
    v_kind := v_res ->> 'kind';
    if v_kind not in ('paper', 'material', 'important_question') then
      raise exception 'invalid_kind';
    end if;
    v_material_type := (v_res ->> 'materialType')::public.material_type;
    if (v_kind = 'paper') <> (v_material_type = 'question_paper')
       or (v_kind = 'important_question') <> (v_material_type = 'important_questions') then
      raise exception 'kind_type_mismatch';
    end if;
    if v_source = 'sitttr_official' and v_material_type not in ('syllabus', 'lab_manual', 'question_paper') then
      raise exception 'invalid_official_material_type';
    end if;
    v_title := btrim(v_res ->> 'title');
    v_description := left(coalesce(v_res ->> 'description', ''), 4000);
    if char_length(v_title) not between 3 and 160 then
      raise exception 'invalid_title';
    end if;
    v_course := (v_res ->> 'courseId')::uuid;
    v_branch := nullif(v_res ->> 'branchId', '')::uuid;
    v_semester := (v_res ->> 'semesterId')::uuid;
    v_subject := (v_res ->> 'subjectId')::uuid;
    if jsonb_typeof(v_res -> 'applicableBranchIds') = 'array' and jsonb_array_length(v_res -> 'applicableBranchIds') > 0 then
      select array_agg(distinct b.id order by b.id)
        into v_applicable_branches
        from jsonb_array_elements_text(v_res -> 'applicableBranchIds') el(val)
        join public.branches b on b.id = el.val::uuid and b.course_id = v_course and b.is_active = true;
      if v_branch is not null
         or v_applicable_branches is null
         or cardinality(v_applicable_branches) <> jsonb_array_length(v_res -> 'applicableBranchIds')
         or cardinality(v_applicable_branches) < 2 then
        raise exception 'invalid_branch_scope';
      end if;
    end if;
    v_academic_year := nullif(v_res ->> 'academicYear', '');
    v_page_count := greatest(1, least(2000, coalesce((v_res ->> 'pageCount')::integer, 1)));

    if v_hash is null or v_hash !~ '^[a-f0-9]{64}$' or v_size is null or v_size < 1 or v_size > 10485760 then
      raise exception 'invalid_file_metadata';
    end if;
    if v_dedup_key is null or position('|' || v_subject::text || '|' in v_dedup_key) = 0 then
      raise exception 'invalid_dedup_key';
    end if;

    -- Revision isolation: the subject row itself MUST belong to v_revision.
    select s.code, s.applicable_branch_ids into v_subject_code, v_subject_branches
      from public.subjects s
     where s.id = v_subject and s.is_active = true
       and s.course_id = v_course and s.semester_id = v_semester
       and s.revision = v_revision
       and (
         (s.branch_id is not null and s.branch_id = v_branch and v_applicable_branches is null)
         or (
           s.branch_id is null
           and (v_branch is null or (s.applicable_branch_ids is not null and v_branch = any(s.applicable_branch_ids)))
           and (v_applicable_branches is null or (v_applicable_branches @> s.applicable_branch_ids and s.applicable_branch_ids @> v_applicable_branches))
         )
       );
    if not found then
      raise exception 'subject_mismatch';
    end if;
    if v_subject_branches is not null then
      v_branch := null;
      v_applicable_branches := v_subject_branches;
    end if;

    -- Cross-table hash check + per-table source_url / dedup / normalised metadata.
    select 'paper', p.id, p.revision into v_existing_kind, v_existing_id, v_existing_revision
      from public.previous_year_papers p
     where p.file_hash = v_hash
        or (p.ingestion_source = v_source and p.source_url = v_url)
        or (v_kind = 'paper' and (
          p.dedup_key = v_dedup_key
          or (
            p.subject_id = v_subject
            and p.exam_type = (v_res ->> 'examType')
            and p.exam_year = nullif(v_res ->> 'examYear', '')::smallint
            and replace(public.ingestion_norm_text(p.exam_session), ' ', '') = replace(public.ingestion_norm_text(v_res ->> 'examSession'), ' ', '')
          )
        ))
     order by (p.source_url = v_url) desc, (p.file_hash = v_hash) desc
     limit 1;

    if v_existing_id is null then
      select 'material', m.id, m.revision into v_existing_kind, v_existing_id, v_existing_revision
        from public.study_materials m
       where m.file_hash = v_hash
          or (m.ingestion_source = v_source and m.source_url = v_url)
          or (v_kind = 'material' and (
            m.dedup_key = v_dedup_key
            or (
              m.subject_id = v_subject
              and m.material_type = v_material_type
              and public.ingestion_norm_text(m.title) = public.ingestion_norm_text(v_title)
            )
          ))
       order by (m.source_url = v_url) desc, (m.file_hash = v_hash) desc
       limit 1;
    end if;

    if v_existing_id is null then
      select 'important_question', q.id, q.revision into v_existing_kind, v_existing_id, v_existing_revision
        from public.important_questions q
       where q.file_hash = v_hash
          or (q.ingestion_source = v_source and q.source_url = v_url)
          or (v_kind = 'important_question' and (
            q.dedup_key = v_dedup_key
            or (
              q.subject_id = v_subject
              and public.ingestion_norm_text(q.title) = public.ingestion_norm_text(v_title)
            )
          ))
       order by (q.source_url = v_url) desc, (q.file_hash = v_hash) desc
       limit 1;
    end if;

    if v_existing_id is not null then
      -- Adopt provenance onto an existing/manual row without EVER changing its
      -- moderation state OR its curriculum revision.
      begin
        if v_existing_kind = 'paper' then
          update public.previous_year_papers
             set ingestion_source = coalesce(ingestion_source, v_source),
                 source_url = coalesce(source_url, v_url),
                 source_index_url = coalesce(source_index_url, v_index_url),
                 official_source_url = coalesce(official_source_url, v_official_url),
                 file_hash = coalesce(file_hash, v_hash),
                 dedup_key = coalesce(dedup_key, case when v_existing_kind = v_kind then v_dedup_key else null end),
                 synced_at = coalesce(synced_at, now())
           where id = v_existing_id;
        elsif v_existing_kind = 'material' then
          update public.study_materials
             set ingestion_source = coalesce(ingestion_source, v_source),
                 source_url = coalesce(source_url, v_url),
                 source_index_url = coalesce(source_index_url, v_index_url),
                 official_source_url = coalesce(official_source_url, v_official_url),
                 file_hash = coalesce(file_hash, v_hash),
                 dedup_key = coalesce(dedup_key, case when v_existing_kind = v_kind then v_dedup_key else null end),
                 synced_at = coalesce(synced_at, now())
           where id = v_existing_id;
        else
          update public.important_questions
             set ingestion_source = coalesce(ingestion_source, v_source),
                 source_url = coalesce(source_url, v_url),
                 source_index_url = coalesce(source_index_url, v_index_url),
                 official_source_url = coalesce(official_source_url, v_official_url),
                 file_hash = coalesce(file_hash, v_hash),
                 dedup_key = coalesce(dedup_key, case when v_existing_kind = v_kind then v_dedup_key else null end),
                 synced_at = coalesce(synced_at, now())
           where id = v_existing_id;
        end if;
      exception when unique_violation then
        null;
      end;

      v_duplicate := v_duplicate + 1;
      update public.resource_ingestion_items
         set status = 'duplicate', resource_kind = v_existing_kind, resource_id = v_existing_id,
             reason = case
               when v_existing_revision is not null and v_existing_revision <> v_revision
                 then 'Identical bytes already stored under Revision ' || v_existing_revision || '; existing revision left unchanged'
               else 'Matched existing library record by hash or normalised metadata'
             end,
             revision = v_revision, official_source_url = coalesce(official_source_url, v_official_url),
             subject_code = v_subject_code, title = v_title, file_hash = v_hash, dedup_key = v_dedup_key,
             attempts = attempts + 1, last_attempt_at = now(), updated_at = now()
       where source_url = v_url;
      v_results := v_results || jsonb_build_array(jsonb_build_object(
        'source_url', v_url, 'outcome', 'duplicate', 'kind', v_existing_kind, 'resource_id', v_existing_id
      ));
      continue;
    end if;

    -- New verified document: storage object must already exist at the expected path.
    v_bucket := v_item ->> 'storageBucket';
    v_path := nullif(btrim(v_item ->> 'storagePath'), '');
    if v_path is null or v_bucket is null or not exists (
      select 1 from storage.objects o where o.bucket_id = v_bucket and o.name = v_path
    ) then
      raise exception 'uploaded_file_missing';
    end if;

    if v_mode = 'review' then
      if v_bucket <> 'submissions' or v_path !~ ('^' || v_uid::text || '/[0-9a-fA-F-]{36}\.pdf$') then
        raise exception 'invalid_submission_path';
      end if;
      v_submission_id := (regexp_match(v_path, '/([0-9a-fA-F-]{36})\.pdf$'))[1]::uuid;
      begin
        insert into public.student_submissions (
          id, user_id, title, description, material_type, course_id, branch_id, semester_id, subject_id,
          revision, applicable_branch_ids, subject_code_text, academic_year, exam_session, file_path, file_name, file_size, mime_type,
          file_hash, page_count, analysis, show_contributor
        ) values (
          v_submission_id, v_uid, v_title, v_description, v_material_type, v_course, v_branch, v_semester, v_subject,
          v_revision, v_applicable_branches, v_subject_code, v_academic_year, left(coalesce(v_res ->> 'examSession', ''), 60),
          v_path, left(coalesce(nullif(v_cand ->> 'fileName', ''), v_subject_code || '.pdf'), 240),
          v_size, 'application/pdf', v_hash, v_page_count,
          jsonb_build_object(
            'ingested_from', v_url, 'official_source_url', v_official_url, 'revision', v_revision,
            'dedup_key', v_dedup_key, 'reasons', coalesce(v_res -> 'reasons', '[]'::jsonb)
          ),
          false
        );
      exception
        when unique_violation or raise_exception then
          if sqlerrm <> 'duplicate_submission' and sqlstate <> '23505' then
            raise;
          end if;
          v_duplicate := v_duplicate + 1;
          update public.resource_ingestion_items
             set status = 'duplicate', reason = 'An identical file is already in the moderation queue',
                 revision = v_revision, file_hash = v_hash, dedup_key = v_dedup_key, attempts = attempts + 1,
                 last_attempt_at = now(), updated_at = now()
           where source_url = v_url;
          v_results := v_results || jsonb_build_array(jsonb_build_object('source_url', v_url, 'outcome', 'duplicate'));
          continue;
      end;

      v_queued := v_queued + 1;
      update public.resource_ingestion_items
         set status = 'queued_review', submission_id = v_submission_id, resource_kind = v_kind,
             revision = v_revision, official_source_url = coalesce(official_source_url, v_official_url),
             subject_code = v_subject_code, title = v_title, file_hash = v_hash, dedup_key = v_dedup_key,
             reason = 'Queued for admin verification', attempts = attempts + 1, last_attempt_at = now(), updated_at = now()
       where source_url = v_url;
      v_results := v_results || jsonb_build_array(jsonb_build_object(
        'source_url', v_url, 'outcome', 'queued_review', 'submission_id', v_submission_id
      ));
      continue;
    end if;

    -- auto_publish
    if v_bucket <> 'materials' or v_path !~ '^[0-9]{4}/[0-9]{4}/[0-9a-fA-F-]{36}\.pdf$' then
      raise exception 'invalid_material_path';
    end if;

    if v_kind = 'paper' then
      v_exam_session := left(coalesce(v_res ->> 'examSession', ''), 60);
      v_exam_year := (v_res ->> 'examYear')::smallint;
      v_exam_type := coalesce(v_res ->> 'examType', 'regular');
      if char_length(v_exam_session) < 2 or v_exam_year is null or v_exam_year not between 1990 and 2100
         or v_exam_type not in ('regular', 'supplementary', 'improvement', 'model') then
        raise exception 'invalid_exam_metadata';
      end if;
      insert into public.previous_year_papers (
        title, description, course_id, branch_id, applicable_branch_ids, semester_id, subject_id, revision, subject_code,
        exam_session, exam_year, exam_type, file_path, file_name, file_size, mime_type, page_count, file_hash,
        contributor_id, contributor_name, is_verified, is_published, approved_by,
        ingestion_source, source_url, official_source_url, source_index_url, dedup_key, synced_at
      ) values (
        v_title, v_description, v_course, v_branch, v_applicable_branches, v_semester, v_subject, v_revision, v_subject_code,
        v_exam_session, v_exam_year, v_exam_type, v_path,
        left(coalesce(nullif(v_cand ->> 'fileName', ''), v_subject_code || '.pdf'), 240),
        v_size, 'application/pdf', v_page_count, v_hash,
        null, v_institution, true, true, v_uid,
        v_source, v_url, v_official_url, v_index_url, v_dedup_key, now()
      ) returning id into v_resource_id;
    elsif v_kind = 'important_question' then
      insert into public.important_questions (
        title, description, course_id, branch_id, applicable_branch_ids, semester_id, subject_id, revision, subject_code,
        academic_year, file_path, file_name, file_size, mime_type, page_count, file_hash,
        contributor_id, contributor_name, is_verified, is_published, approved_by,
        ingestion_source, source_url, official_source_url, source_index_url, dedup_key, synced_at
      ) values (
        v_title, v_description, v_course, v_branch, v_applicable_branches, v_semester, v_subject, v_revision, v_subject_code,
        v_academic_year, v_path, left(coalesce(nullif(v_cand ->> 'fileName', ''), v_subject_code || '.pdf'), 240),
        v_size, 'application/pdf', v_page_count, v_hash,
        null, v_institution, true, true, v_uid,
        v_source, v_url, v_official_url, v_index_url, v_dedup_key, now()
      ) returning id into v_resource_id;
    else
      insert into public.study_materials (
        title, description, material_type, course_id, branch_id, applicable_branch_ids, semester_id, subject_id, revision, subject_code,
        academic_year, file_path, file_name, file_size, mime_type, page_count, file_hash,
        contributor_id, contributor_name, is_verified, is_published, approved_by,
        ingestion_source, source_url, official_source_url, source_index_url, dedup_key, synced_at
      ) values (
        v_title, v_description, v_material_type, v_course, v_branch, v_applicable_branches, v_semester, v_subject, v_revision, v_subject_code,
        v_academic_year, v_path, left(coalesce(nullif(v_cand ->> 'fileName', ''), v_subject_code || '.pdf'), 240),
        v_size, 'application/pdf', v_page_count, v_hash,
        null, v_institution, true, true, v_uid,
        v_source, v_url, v_official_url, v_index_url, v_dedup_key, now()
      ) returning id into v_resource_id;
    end if;

    v_inserted := v_inserted + 1;
    update public.resource_ingestion_items
       set status = 'published', resource_kind = v_kind, resource_id = v_resource_id,
           revision = v_revision, official_source_url = coalesce(official_source_url, v_official_url),
           subject_code = v_subject_code, title = v_title, file_hash = v_hash, dedup_key = v_dedup_key,
           reason = null, attempts = attempts + 1, last_attempt_at = now(), updated_at = now()
     where source_url = v_url;

    insert into public.moderation_logs (actor_id, action, target_type, target_id, details)
    values (
      v_uid, 'resource_ingested', v_kind, v_resource_id,
      jsonb_build_object(
        'source', v_source, 'revision', v_revision, 'source_url', v_url,
        'official_source_url', v_official_url, 'file_hash', v_hash, 'dedup_key', v_dedup_key
      )
    );

    v_results := v_results || jsonb_build_array(jsonb_build_object(
      'source_url', v_url, 'outcome', 'published', 'kind', v_kind, 'resource_id', v_resource_id
    ));
  end loop;

  select count(*) into v_remaining
    from public.resource_ingestion_items i
   where (i.status = 'discovered' or (i.status = 'failed' and i.attempts < 3))
     and (v_run_source is null or i.ingestion_source = v_run_source)
     and (v_run_revision is null or i.revision = v_run_revision);

  v_run_status := case
    when coalesce(p_run ->> 'error_code', '') <> '' and v_inserted = 0 and v_queued = 0 then 'failed'
    when v_failed > 0 or v_quarantined > 0 or coalesce(p_run ->> 'error_code', '') <> '' then 'partial'
    else 'success'
  end;

  insert into public.resource_ingestion_runs (
    status, trigger_source, actor_id, started_at, finished_at, duration_ms, dry_run, source_filter, revision_filter,
    discovered_count, examined_count, inserted_count, queued_count, duplicate_count,
    quarantined_count, excluded_count, failed_count, remaining_count, error_code, error_message, details
  ) values (
    v_run_status, v_trigger, v_uid, v_started, now(),
    greatest(0, floor(extract(epoch from (now() - v_started)) * 1000))::integer,
    false, v_run_source, v_run_revision,
    coalesce(nullif(p_run ->> 'discovered_count', '')::integer, 0),
    jsonb_array_length(coalesce(p_items, '[]'::jsonb)),
    v_inserted, v_queued, v_duplicate, v_quarantined, v_excluded, v_failed, v_remaining,
    nullif(left(coalesce(p_run ->> 'error_code', ''), 80), ''),
    nullif(left(coalesce(p_run ->> 'error_message', ''), 500), ''),
    coalesce(p_run -> 'details', '{}'::jsonb)
  ) returning id into v_run_id;

  return jsonb_build_object(
    'status', v_run_status,
    'run_id', v_run_id,
    'mode', v_mode,
    'inserted', v_inserted,
    'queued', v_queued,
    'duplicate', v_duplicate,
    'quarantined', v_quarantined,
    'excluded', v_excluded,
    'failed', v_failed,
    'remaining', v_remaining,
    'results', v_results
  );
end;
$$;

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
  v_revision text;
  v_official_url text;
  v_subject_code text;
  v_subject_branches uuid[];
  v_applicable_branches uuid[];
  v_academic_year text;
  v_exam_session text;
  v_exam_year smallint;
  v_exam_type text;
  v_contributor_name text;
  v_resource_id uuid;
  v_kind text;
  v_ing public.resource_ingestion_items%rowtype;
  v_provenance jsonb := '{}'::jsonb;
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

  select * into v_ing from public.resource_ingestion_items where submission_id = p_submission_id limit 1;
  v_revision := coalesce(
    nullif(btrim(p_overrides ->> 'revision'), ''),
    nullif(v_ing.revision, ''),
    nullif(v_sub.revision, ''),
    '2021'
  );
  if not exists (select 1 from public.revision_schemes r where r.code = v_revision) then
    raise exception 'invalid_revision';
  end if;
  v_official_url := coalesce(
    nullif(btrim(p_overrides ->> 'official_source_url'), ''),
    v_ing.official_source_url,
    nullif(v_sub.analysis ->> 'official_source_url', '')
  );
  if v_official_url is not null and not public.sitttr_official_url_allowed(v_official_url) then
    raise exception 'invalid_official_source_url';
  end if;

  if v_ing.id is not null then
    v_provenance := jsonb_build_object(
      'ingestion_source', v_ing.ingestion_source,
      'source_url', v_ing.source_url,
      'official_source_url', v_official_url,
      'source_index_url', v_ing.source_index_url,
      'dedup_key', v_ing.dedup_key,
      'revision', v_revision,
      'synced_at', now()
    );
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
    select s.code, s.applicable_branch_ids into v_subject_code, v_subject_branches
      from public.subjects s
     where s.id = v_subject
       and s.semester_id = v_semester
       and s.course_id = v_course
       and s.revision = v_revision
       and (
         s.branch_id = v_branch
         or (s.branch_id is null and (v_branch is null or s.applicable_branch_ids is null or v_branch = any(s.applicable_branch_ids)))
       );
    if not found then
      raise exception 'subject_mismatch';
    end if;
    if v_subject_branches is not null then
      v_branch := null;
      v_applicable_branches := v_subject_branches;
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
  elsif v_ing.id is not null then
    v_contributor_name := case v_ing.ingestion_source
      when 'nss_pandalam' then 'NSS Polytechnic, Pandalam'
      when 'wptc_kayamkulam' then 'WPTC Kayamkulam'
      when 'sitttr_official' then 'SITTTR Kalamassery (DTE / SBTE Kerala)'
      else 'POLY PMNA Study Hub'
    end;
  end if;

  perform set_config('polyhub.internal', 'on', true);

  if v_type = 'question_paper' then
    v_kind := 'paper';
    if p_overrides ? 'exam_year' and (p_overrides->>'exam_year') ~ '^\d{4}$' then
      v_exam_year := (p_overrides->>'exam_year')::smallint;
    else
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
      submission_id, title, description, course_id, branch_id, applicable_branch_ids, semester_id, subject_id, revision, subject_code,
      exam_session, exam_year, exam_type, file_path, file_name, file_size, mime_type, page_count, file_hash,
      contributor_id, contributor_name, approved_by,
      ingestion_source, source_url, official_source_url, source_index_url, dedup_key, synced_at
    ) values (
      v_sub.id, v_title, v_description, v_course, v_branch, v_applicable_branches, v_semester, v_subject, v_revision, v_subject_code,
      left(v_exam_session, 60), v_exam_year, v_exam_type, p_public_file_path, v_sub.file_name, v_sub.file_size,
      coalesce(v_sub.mime_type, 'application/pdf'), v_sub.page_count, v_sub.file_hash,
      v_sub.user_id, v_contributor_name, v_admin,
      v_ing.ingestion_source, v_ing.source_url, v_official_url, v_ing.source_index_url, v_ing.dedup_key,
      case when v_ing.id is not null then now() else null end
    ) returning id into v_resource_id;

  elsif v_type = 'important_questions' then
    v_kind := 'important_question';
    insert into public.important_questions (
      submission_id, title, description, course_id, branch_id, applicable_branch_ids, semester_id, subject_id, revision, subject_code,
      academic_year, content, file_path, file_name, file_size, mime_type, page_count, file_hash,
      contributor_id, contributor_name, approved_by,
      ingestion_source, source_url, official_source_url, source_index_url, dedup_key, synced_at
    ) values (
      v_sub.id, v_title, v_description, v_course, v_branch, v_applicable_branches, v_semester, v_subject, v_revision, v_subject_code,
      v_academic_year, v_sub.text_content, p_public_file_path, v_sub.file_name, v_sub.file_size,
      v_sub.mime_type, v_sub.page_count, v_sub.file_hash,
      v_sub.user_id, v_contributor_name, v_admin,
      v_ing.ingestion_source, v_ing.source_url, v_official_url, v_ing.source_index_url, v_ing.dedup_key,
      case when v_ing.id is not null then now() else null end
    ) returning id into v_resource_id;

  else
    v_kind := 'material';
    insert into public.study_materials (
      submission_id, title, description, material_type, course_id, branch_id, applicable_branch_ids, semester_id, subject_id, revision, subject_code,
      academic_year, file_path, file_name, file_size, mime_type, page_count, file_hash,
      contributor_id, contributor_name, approved_by,
      ingestion_source, source_url, official_source_url, source_index_url, dedup_key, synced_at
    ) values (
      v_sub.id, v_title, v_description, v_type, v_course, v_branch, v_applicable_branches, v_semester, v_subject, v_revision, v_subject_code,
      v_academic_year, p_public_file_path, v_sub.file_name, v_sub.file_size,
      coalesce(v_sub.mime_type, 'application/pdf'), v_sub.page_count, v_sub.file_hash,
      v_sub.user_id, v_contributor_name, v_admin,
      v_ing.ingestion_source, v_ing.source_url, v_official_url, v_ing.source_index_url, v_ing.dedup_key,
      case when v_ing.id is not null then now() else null end
    ) returning id into v_resource_id;
  end if;

  update public.student_submissions
     set status = 'approved',
         title = v_title,
         description = v_description,
         material_type = v_type,
         course_id = v_course,
         branch_id = v_branch,
         applicable_branch_ids = v_applicable_branches,
         semester_id = v_semester,
         subject_id = v_subject,
         revision = v_revision,
         subject_code_text = v_subject_code,
         academic_year = v_academic_year,
         exam_session = v_exam_session,
         reviewed_by = v_admin,
         reviewed_at = now(),
         admin_note = coalesce(p_overrides->>'admin_note', admin_note),
         published_kind = v_kind,
         published_id = v_resource_id
   where id = p_submission_id;

  if v_ing.id is not null then
    update public.resource_ingestion_items
       set status = 'published', resource_kind = v_kind, resource_id = v_resource_id, updated_at = now()
     where id = v_ing.id;
  end if;

  insert into public.moderation_logs (actor_id, action, target_type, target_id, details)
  values (v_admin, 'submission_approved', 'submission', p_submission_id,
          jsonb_build_object('published_kind', v_kind, 'published_id', v_resource_id, 'overrides', p_overrides) || v_provenance);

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

grant execute on function public.resource_ingestion_commit(jsonb, jsonb, text) to anon, authenticated;
grant execute on function public.admin_approve_submission(uuid, jsonb, text) to authenticated;
