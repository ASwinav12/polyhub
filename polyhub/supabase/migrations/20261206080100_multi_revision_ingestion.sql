-- ============================================================================
-- PolyHub 0018: multi-revision SBTE Kerala / SITTTR support (2015–2026)
--
-- 1. Adds public.revision_schemes with verified availability & official
--    SITTTR / SBTE provenance for 2015, 2019 (Part-Time P), 2021, 2022 (KGCE
--    certificate — explicitly NOT a diploma scheme) and 2026.
-- 2. Tags subjects, study_materials, previous_year_papers, important_questions,
--    student_submissions and resource_ingestion_items with `revision` (default
--    '2021' preserves every existing row) and scopes subject uniqueness to
--    (course_id, branch_id, semester_id, revision, code).
-- 3. Records official_source_url alongside the commit-pinned mirror URL so
--    official SITTTR PDFs keep an auditable official origin link.
-- 4. Hardens plan/commit/approval RPCs: subject lookups MUST match the
--    verified revision, candidate vs resource revisions must agree, provenance
--    adoption never mutates an existing row's revision, and batches can be
--    filtered by source and/or revision.
-- ============================================================================

-- --------------------------------------------------------- revision schemes ----
create table if not exists public.revision_schemes (
  code text primary key check (code in ('2015', '2019', '2021', '2022', '2026')),
  label text not null,
  short_label text not null,
  programme_kind text not null check (programme_kind in ('diploma_full_time', 'diploma_part_time', 'certificate_kgce')),
  availability text not null check (
    availability in ('verified_available', 'part_time_2015_curriculum', 'no_diploma_scheme', 'rolling_out')
  ),
  effective_from text not null,
  official_index_url text not null,
  reference_url text,
  summary text not null,
  official_documents jsonb not null default '[]'::jsonb,
  sort_order smallint not null,
  updated_at timestamptz not null default now()
);

alter table public.revision_schemes enable row level security;
grant select on public.revision_schemes to anon, authenticated;
grant insert, update, delete on public.revision_schemes to authenticated;

drop policy if exists revision_schemes_read on public.revision_schemes;
create policy revision_schemes_read on public.revision_schemes
  for select to anon, authenticated using (true);
drop policy if exists revision_schemes_write on public.revision_schemes;
create policy revision_schemes_write on public.revision_schemes
  for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));

insert into public.revision_schemes (
  code, label, short_label, programme_kind, availability, effective_from,
  official_index_url, reference_url, summary, official_documents, sort_order
) values
  (
    '2026', 'Revision 2026', 'Rev 2026', 'diploma_full_time', 'rolling_out', '2026–27',
    'https://www.sitttrkerala.ac.in/index.php?r=site%2Fdiploma-syllabus&scheme=REV2026',
    'https://sitttrkerala.ac.in/syllabus/rev2026/diploma-curriculum-2026-rules-and-regulations.pdf',
    'Diploma Curriculum Revision 2026 rolling out from 2026–27. Only courses with an official SITTTR Revision 2026 syllabus (currently Semesters 1–2 core) are accepted; speculative notes for unreleased semesters are rejected.',
    '[
      {"slug":"rules-and-regulations","title":"Diploma Curriculum Revision 2026 — Rules & Regulations","officialUrl":"https://sitttrkerala.ac.in/syllabus/rev2026/diploma-curriculum-2026-rules-and-regulations.pdf","sha256":"548f5511ca5085d99131fd5b9f7e58dc7ccb5b9aae4cc7863ddc72d3c7d29a5f","bytes":1246273,"mirrorPath":"sitttr/revision-2026/syllabus/_general/semester-unspecified/rules-and-regulations.pdf"},
      {"slug":"activity-points","title":"Diploma Curriculum Revision 2026 — Activity Points","officialUrl":"https://sitttrkerala.ac.in/syllabus/rev2026/diploma-curriculum-2026-activity-points.pdf","sha256":"b98870e4f2103f68f75281c9c38f8fe545e491b230a3ca63f45666758d719c74","bytes":1006950,"mirrorPath":"sitttr/revision-2026/syllabus/_general/semester-unspecified/activity-points.pdf"}
    ]'::jsonb,
    1
  ),
  (
    '2021', 'Revision 2021', 'Rev 2021', 'diploma_full_time', 'verified_available', '2021–22 (Lateral Entry 2022–23)',
    'https://www.sitttrkerala.ac.in/index.php?r=site%2Fdiploma-syllabus&scheme=REV2021',
    'https://sitttrkerala.ac.in/syllabus/rev2021/rules-rev2021.pdf',
    'Outcome-Based Education (OBE) full-time diploma curriculum from 2021–22 admissions, including 2022–23 through 2025–26 full-time batches (TED (21) / 75-mark module-outcome pattern).',
    '[
      {"slug":"rules-and-regulations","title":"Revision 2021 — Rules & Regulations","officialUrl":"https://sitttrkerala.ac.in/syllabus/rev2021/rules-rev2021.pdf","sha256":"4fb4cb337c2807f37346e1a3aa9c967d631477452a006554c20872eabf55a5d0","bytes":225936,"mirrorPath":"sitttr/revision-2021/syllabus/_general/semester-unspecified/rules-and-regulations.pdf"},
      {"slug":"handbook","title":"Revision 2021 — OBE Curriculum Handbook","officialUrl":"https://sitttrkerala.ac.in/syllabus/rev2021/handbook-rev2021.pdf","sha256":"e6c51c51f9193cf34e0a7c4bdf4516aa873eb0870dc37de8ba4e9e27aa622b02","bytes":523973,"mirrorPath":"sitttr/revision-2021/syllabus/_general/semester-unspecified/handbook.pdf"},
      {"slug":"student-activity-points","title":"Revision 2021 — Student Activity Points","officialUrl":"https://www.sitttrkerala.ac.in/index.php?r=site%2Fdiploma-syllabus-show&course=student-activity-points","sha256":"2a51f377a2fb06d75cb90099bad0bdccd2a217ce234cd144e148b180b9d483cc","bytes":88574,"mirrorPath":"sitttr/revision-2021/syllabus/_general/semester-unspecified/student-activity-points.pdf"}
    ]'::jsonb,
    2
  ),
  (
    '2019', 'Revision 2019 (Part-Time P)', 'Rev 2019 (P)', 'diploma_part_time', 'part_time_2015_curriculum', '2019–20 (Part-Time)',
    'https://www.sitttrkerala.ac.in/index.php?r=site%2Fdiploma-syllabus&scheme=REV2015',
    'https://www.sbte.kerala.gov.in/downloadAttachment/359e4ebd-05b9-4ab7-98bb-3dd9d5767a96',
    'SBTE labels Part-Time diploma admissions from 2019 onwards as "Revision (2019) P". Part-Time programmes follow the Revision 2015 curriculum structure; only documents explicitly verified as Part-Time / Revision (2019) P are filed here — full-time Rev 2015 files are never relabelled.',
    '[]'::jsonb,
    3
  ),
  (
    '2015', 'Revision 2015', 'Rev 2015', 'diploma_full_time', 'verified_available', '2015–16',
    'https://www.sitttrkerala.ac.in/index.php?r=site%2Fdiploma-syllabus&scheme=REV2015',
    'https://sitttrkerala.ac.in/index.php?r=site%2Fdiploma-modelqp&scheme=REV2015',
    'Full-time diploma curriculum introduced from 2015–16 (TED (15) / 100-mark pattern). Official SITTTR syllabi and model question papers are verified and stored under Rev 2015 only.',
    '[]'::jsonb,
    4
  ),
  (
    '2022', 'Revision 2022 (KGCE Certificate)', '2022 (KGCE)', 'certificate_kgce', 'no_diploma_scheme', '2022–23 (KGCE only)',
    'https://sitttrkerala.ac.in/syllabus/kgce-2022/SYL-CT.pdf',
    'https://sitttrkerala.ac.in/syllabus/rev2021/rules-rev2021.pdf',
    'No separate full-time Diploma "Revision 2022" exists: 2022–23 full-time diploma admissions follow Revision 2021. SITTTR''s Revision 2022 syllabus is KGCE/KGTE (certificate level, NSQF 4), kept strictly separate from diploma resources.',
    '[
      {"slug":"kgce-ct","title":"KGCE Revision 2022 Syllabus — Computer Technology (Certificate, non-diploma)","officialUrl":"https://sitttrkerala.ac.in/syllabus/kgce-2022/SYL-CT.pdf"},
      {"slug":"kgce-au","title":"KGCE Revision 2022 Syllabus — Automobile (Certificate, non-diploma)","officialUrl":"https://sitttrkerala.ac.in/syllabus/kgce-2022/SYL-AU.pdf"},
      {"slug":"kgce-el","title":"KGCE Revision 2022 Syllabus — Electronics (Certificate, non-diploma)","officialUrl":"https://sitttrkerala.ac.in/syllabus/kgce-2022/SYL-EL.pdf"}
    ]'::jsonb,
    5
  )
on conflict (code) do update
  set label = excluded.label,
      short_label = excluded.short_label,
      programme_kind = excluded.programme_kind,
      availability = excluded.availability,
      effective_from = excluded.effective_from,
      official_index_url = excluded.official_index_url,
      reference_url = excluded.reference_url,
      summary = excluded.summary,
      official_documents = excluded.official_documents,
      sort_order = excluded.sort_order,
      updated_at = now();

-- -------------------------------------------------------- revision columns ----
do $$
declare
  t text;
begin
  foreach t in array array[
    'subjects', 'study_materials', 'previous_year_papers',
    'important_questions', 'student_submissions', 'resource_ingestion_items'
  ] loop
    execute format('alter table public.%I add column if not exists revision text not null default ''2021''', t);
    execute format('update public.%I set revision = ''2021'' where revision is null', t);
    if not exists (
      select 1 from pg_constraint c
      join pg_class r on r.oid = c.conrelid
      join pg_namespace n on n.oid = r.relnamespace
      where n.nspname = 'public' and r.relname = t and c.conname = t || '_revision_fkey'
    ) then
      execute format(
        'alter table public.%I add constraint %I foreign key (revision) references public.revision_schemes(code)',
        t, t || '_revision_fkey'
      );
    end if;
  end loop;

  foreach t in array array[
    'study_materials', 'previous_year_papers', 'important_questions', 'resource_ingestion_items'
  ] loop
    execute format('alter table public.%I add column if not exists official_source_url text', t);
  end loop;
end;
$$;

alter table public.resource_ingestion_runs add column if not exists revision_filter text;

alter table public.subjects drop constraint if exists subjects_unique_code;
alter table public.subjects
  add constraint subjects_unique_code unique nulls not distinct (course_id, branch_id, semester_id, revision, code);

create index if not exists subjects_revision_idx on public.subjects (revision, semester_id) where is_active;
create index if not exists materials_revision_idx on public.study_materials (revision, is_published, semester_id);
create index if not exists papers_revision_idx on public.previous_year_papers (revision, is_published, exam_year desc);
create index if not exists iq_revision_idx on public.important_questions (revision, is_published);
create index if not exists resource_ingestion_items_revision_idx on public.resource_ingestion_items (revision, status);

alter table public.resource_ingestion_items drop constraint if exists resource_ingestion_items_ingestion_source_check;
alter table public.resource_ingestion_items
  add constraint resource_ingestion_items_ingestion_source_check
  check (ingestion_source in ('nss_pandalam', 'wptc_kayamkulam', 'polypmna_notes', 'sitttr_official'));

-- ------------------------------------------------------------- URL guards ----
create or replace function public.ingestion_url_allowed(p_url text)
returns boolean
language plpgsql immutable set search_path = ''
as $$
declare
  v_host text;
  v_path text;
  v_query text;
begin
  if p_url is null or char_length(p_url) > 1000 then
    return false;
  end if;
  if p_url !~ '^https://[A-Za-z0-9.-]+(?::443)?/[A-Za-z0-9/._~%()+-]*(?:\?[A-Za-z0-9/=&%._+:-]*)?$' then
    return false;
  end if;
  v_host := lower(substring(p_url from '^https://([^/:?#]+)'));
  v_path := substring(p_url from '^https://[^/]+(/[^?#]*)');
  v_query := coalesce(substring(p_url from '(\?[^#]*)$'), '');
  if v_path is null
     or position('..' in v_path) > 0
     or position('%2e' in lower(v_path)) > 0
     or position('%2f' in lower(v_path)) > 0
     or position('%5c' in lower(v_path)) > 0
     or position('\' in v_path) > 0 then
    return false;
  end if;
  if v_host in ('nsspolytechnic.ac.in', 'www.nsspolytechnic.ac.in') then
    return v_path = '/questions.php' or v_path like '/pdf/questions/%';
  elsif v_host in ('wptckylm.org', 'www.wptckylm.org') then
    return v_path in ('/prevQuestions.php', '/PrintQues.php', '/frmprevQuestions.php') or v_path like '/QP/%';
  elsif v_host = 'raw.githubusercontent.com' then
    return v_path ~ '^/nandurpm/poly-pmna-pdf-files/[a-f0-9]{40}/notes/(2015|2019|2021|2026)/[A-Za-z0-9._-]+/v[0-9]+/[A-Za-z0-9._-]+\.pdf$'
        or v_path ~ '^/nandurpm/poly-pmna-pdf-files/[a-f0-9]{40}/sitttr/revision-(2015|2019|2021|2026)/(syllabus|model-question-papers?|lab-manual)/([A-Za-z0-9._-]+/){1,3}[A-Za-z0-9._-]+\.pdf$';
  elsif v_host = 'api.github.com' then
    if v_path ~ '^/repos/nandurpm/poly-pmna-pdf-files/contents/manifests/(notes-(2021|2026)|sitttr-(2015|2021|2026))\.json$' then
      return v_query in ('', '?ref=main');
    end if;
    if v_path like '/repos/nandurpm/poly-pmna-pdf-files/contents/notes/%'
       or v_path like '/repos/nandurpm/poly-pmna-pdf-files/contents/sitttr/revision-%' then
      return v_query in ('', '?ref=main') or v_query ~ '^\?ref=[a-f0-9]{40}$';
    end if;
    return v_path = '/repos/nandurpm/poly-pmna-pdf-files/commits'
      and v_query in (
        '?path=manifests/notes-2021.json&sha=main&per_page=1',
        '?path=manifests/notes-2026.json&sha=main&per_page=1',
        '?path=manifests/sitttr-2015.json&sha=main&per_page=1',
        '?path=manifests/sitttr-2021.json&sha=main&per_page=1',
        '?path=manifests/sitttr-2026.json&sha=main&per_page=1'
      );
  end if;
  return false;
end;
$$;

-- Validates official SITTTR provenance URLs stored for mirrored PDFs.
create or replace function public.sitttr_official_url_allowed(p_url text)
returns boolean
language plpgsql immutable set search_path = ''
as $$
declare
  v_host text;
  v_path text;
  v_route text;
begin
  if p_url is null or char_length(p_url) > 1000 then
    return false;
  end if;
  if p_url !~ '^https://[A-Za-z0-9.-]+/[A-Za-z0-9/._~%-]*(?:\?[A-Za-z0-9/=&%._+:-]*)?$' then
    return false;
  end if;
  v_host := lower(substring(p_url from '^https://([^/:?#]+)'));
  if v_host not in ('sitttrkerala.ac.in', 'www.sitttrkerala.ac.in') then
    return false;
  end if;
  v_path := substring(p_url from '^https://[^/]+(/[^?#]*)');
  if v_path is null or position('..' in v_path) > 0 or lower(v_path) ~ '%2[ef]|%5c' then
    return false;
  end if;
  if v_path = '/index.php' then
    v_route := replace(coalesce(substring(p_url from '[?&]r=([^&]*)'), ''), '%2F', '/');
    v_route := replace(v_route, '%2f', '/');
    return v_route in (
      'site/diploma-syllabus-show',
      'site/diploma-model-question-paper-show',
      'site/diploma-syllabus-course-contents',
      'site/diploma-syllabus-courses',
      'site/diploma-syllabus',
      'site/diploma-modelqp',
      'site/download-file'
    );
  end if;
  return v_path ~* '^/syllabus/(rev(2015|2019|2021|2026)|kgce-2022)/[A-Za-z0-9._-]+\.pdf$';
end;
$$;

revoke all on function public.ingestion_url_allowed(text), public.sitttr_official_url_allowed(text)
from public, anon, authenticated;

-- ------------------------------------------------------------------ status ----
create or replace function public.resource_ingestion_status(p_sync_secret text default null)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_is_admin boolean := public.is_admin();
  v_settings jsonb;
  v_counts jsonb;
  v_by_revision jsonb;
  v_schemes jsonb;
begin
  if not v_is_admin and not public.notification_sync_secret_matches(p_sync_secret) then
    raise exception 'forbidden';
  end if;

  select jsonb_object_agg(s.key, s.value) into v_settings
    from public.app_settings s
   where s.key in (
     'ingestion.enabled', 'ingestion.mode', 'ingestion.cooldown_minutes', 'ingestion.batch_size'
   );

  select jsonb_build_object(
    'total', count(*),
    'discovered', count(*) filter (where i.status = 'discovered'),
    'published', count(*) filter (where i.status = 'published'),
    'queued_review', count(*) filter (where i.status = 'queued_review'),
    'duplicate', count(*) filter (where i.status = 'duplicate'),
    'quarantined', count(*) filter (where i.status = 'quarantined'),
    'excluded', count(*) filter (where i.status = 'excluded'),
    'failed', count(*) filter (where i.status = 'failed'),
    'retryable', count(*) filter (where i.status = 'discovered' or (i.status = 'failed' and i.attempts < 3))
  ) into v_counts
  from public.resource_ingestion_items i;

  with queue_rev as (
    select i.revision,
           count(*) as total,
           count(*) filter (where i.status = 'published') as published,
           count(*) filter (where i.status = 'queued_review') as queued_review,
           count(*) filter (where i.status = 'discovered' or (i.status = 'failed' and i.attempts < 3)) as pending,
           count(*) filter (where i.status = 'duplicate') as duplicate,
           count(*) filter (where i.status = 'quarantined') as quarantined
      from public.resource_ingestion_items i
     group by i.revision
  ),
  lib_rev as (
    select revision, count(*) filter (where is_published) as library_published
      from (
        select revision, is_published from public.study_materials
        union all select revision, is_published from public.previous_year_papers
        union all select revision, is_published from public.important_questions
      ) all_rows
     group by revision
  )
  select coalesce(jsonb_object_agg(r.code, jsonb_build_object(
    'subjects', (select count(*) from public.subjects sub where sub.revision = r.code and sub.is_active),
    'library_published', coalesce(l.library_published, 0),
    'queue_total', coalesce(q.total, 0),
    'published', coalesce(q.published, 0),
    'queued_review', coalesce(q.queued_review, 0),
    'pending', coalesce(q.pending, 0),
    'duplicate', coalesce(q.duplicate, 0),
    'quarantined', coalesce(q.quarantined, 0)
  ) order by r.sort_order), '{}'::jsonb)
    into v_by_revision
    from public.revision_schemes r
    left join queue_rev q on q.revision = r.code
    left join lib_rev l on l.revision = r.code;

  select coalesce(jsonb_agg(to_jsonb(r) order by r.sort_order), '[]'::jsonb)
    into v_schemes
    from public.revision_schemes r;

  return jsonb_build_object(
    'enabled', coalesce((v_settings -> 'ingestion.enabled') #>> '{}', 'true') = 'true',
    'mode', case when v_settings -> 'ingestion.mode' = '"review"'::jsonb then 'review' else 'auto_publish' end,
    'cooldown_minutes', case
      when coalesce(v_settings ->> 'ingestion.cooldown_minutes', '') ~ '^\d{1,4}$'
        then least(1440, (v_settings ->> 'ingestion.cooldown_minutes')::integer)
      else 60
    end,
    'batch_size', case
      when coalesce(v_settings ->> 'ingestion.batch_size', '') ~ '^\d+$'
        then greatest(1, least(8, (v_settings ->> 'ingestion.batch_size')::integer))
      else 4
    end,
    'caller_is_admin', v_is_admin,
    'counts', coalesce(v_counts, '{}'::jsonb),
    'by_revision', v_by_revision,
    'schemes', v_schemes,
    'excluded_total', (select count(*) from public.resource_ingestion_exclusions),
    'runs', coalesce((
      select jsonb_agg(to_jsonb(r)) from (
        select * from public.resource_ingestion_runs order by started_at desc limit 10
      ) r
    ), '[]'::jsonb),
    'quarantined', coalesce((
      select jsonb_agg(to_jsonb(q)) from (
        select id, ingestion_source, revision, official_source_url, source_url, source_label, subject_code, title, reason, attempts, updated_at
          from public.resource_ingestion_items
         where status in ('quarantined', 'failed')
         order by updated_at desc limit 30
      ) q
    ), '[]'::jsonb),
    'exclusions', coalesce((
      select jsonb_agg(to_jsonb(x)) from (
        select * from public.resource_ingestion_exclusions order by created_at desc limit 30
      ) x
    ), '[]'::jsonb)
  );
end;
$$;

-- -------------------------------------------------------------------- plan ----
drop function if exists public.resource_ingestion_plan(jsonb, integer, boolean, boolean, text);
drop function if exists public.resource_ingestion_plan(jsonb, integer, boolean, boolean, text, text);

create or replace function public.resource_ingestion_plan(
  p_candidates jsonb,
  p_limit integer default null,
  p_dry_run boolean default false,
  p_force boolean default false,
  p_sync_secret text default null,
  p_source text default null,
  p_revision text default null
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_is_admin boolean := public.is_admin();
  v_enabled boolean := true;
  v_mode text := 'auto_publish';
  v_batch integer := 4;
  v_limit integer;
  v_candidate jsonb;
  v_url text;
  v_source text;
  v_revision text;
  v_official_url text;
  v_invalid integer := 0;
  v_new integer := 0;
  v_known integer := 0;
  v_excluded_now integer := 0;
  v_existing_kind text;
  v_existing_id uuid;
  v_item_status text;
  v_item_source text;
  v_item_revision text;
  v_pending jsonb;
  v_counts jsonb;
begin
  if not v_is_admin and not public.notification_sync_secret_matches(p_sync_secret) then
    raise exception 'forbidden';
  end if;

  if p_source is not null and p_source not in ('nss_pandalam', 'wptc_kayamkulam', 'polypmna_notes', 'sitttr_official') then
    raise exception 'invalid_filter';
  end if;
  if p_revision is not null and not exists (select 1 from public.revision_schemes r where r.code = p_revision) then
    raise exception 'invalid_filter';
  end if;

  if not pg_try_advisory_xact_lock(hashtext('polyhub:resource_ingestion')) then
    return jsonb_build_object('status', 'locked', 'reason', 'ingestion_in_progress');
  end if;

  select
    coalesce(bool_or(s.key = 'ingestion.enabled' and s.value = 'true'::jsonb), true),
    coalesce(max(case when s.key = 'ingestion.mode' and s.value = '"review"'::jsonb then 'review' end), 'auto_publish'),
    greatest(1, least(8, coalesce(max(case
      when s.key = 'ingestion.batch_size' and (s.value #>> '{}') ~ '^\d+$' then (s.value #>> '{}')::integer
    end), 4)))
  into v_enabled, v_mode, v_batch
  from public.app_settings s
  where s.key in ('ingestion.enabled', 'ingestion.mode', 'ingestion.batch_size');

  if not v_is_admin and not p_dry_run then
    return jsonb_build_object(
      'status', 'error',
      'error', 'admin_session_required',
      'message', 'Live ingestion requires an admin session so storage RLS (materials/submissions) is satisfied without a service-role key. Use an admin account or run with dryRun=true.'
    );
  end if;

  if not v_enabled and not v_is_admin then
    return jsonb_build_object('status', 'disabled', 'reason', 'ingestion_disabled', 'mode', v_mode);
  end if;

  v_limit := greatest(1, least(8, coalesce(p_limit, v_batch)));

  if p_candidates is not null and jsonb_typeof(p_candidates) = 'array' then
    if jsonb_array_length(p_candidates) > 2000 then
      raise exception 'invalid_payload';
    end if;
    for v_candidate in select value from jsonb_array_elements(p_candidates) loop
      v_url := nullif(btrim(v_candidate ->> 'sourceUrl'), '');
      v_source := nullif(btrim(v_candidate ->> 'source'), '');
      v_revision := coalesce(
        nullif(btrim(v_candidate ->> 'revision'), ''),
        nullif(btrim(v_candidate -> 'hint' ->> 'revision'), ''),
        '2021'
      );
      v_official_url := nullif(btrim(v_candidate ->> 'officialSourceUrl'), '');
      if v_url is null or v_source not in ('nss_pandalam', 'wptc_kayamkulam', 'polypmna_notes', 'sitttr_official')
         or not exists (select 1 from public.revision_schemes r where r.code = v_revision)
         or (v_official_url is not null and not public.sitttr_official_url_allowed(v_official_url))
         or not public.ingestion_url_allowed(v_url)
         or not public.ingestion_url_allowed(nullif(btrim(v_candidate ->> 'indexUrl'), '')) then
        v_invalid := v_invalid + 1;
        continue;
      end if;

      if exists (select 1 from public.resource_ingestion_exclusions x where x.source_url = v_url) then
        v_excluded_now := v_excluded_now + 1;
        if not p_dry_run then
          insert into public.resource_ingestion_items (
            ingestion_source, revision, official_source_url, source_url, source_index_url, source_label, file_name, hint, expected_sha256,
            status, reason, last_attempt_at
          ) values (
            v_source, v_revision, v_official_url, v_url, left(v_candidate ->> 'indexUrl', 1000), left(coalesce(v_candidate ->> 'sourceLabel', ''), 240),
            left(coalesce(v_candidate ->> 'fileName', ''), 240), coalesce(v_candidate -> 'hint', '{}'::jsonb),
            nullif(v_candidate ->> 'expectedSha256', ''), 'excluded', 'Excluded by administrator', now()
          )
          on conflict (source_url) do update
            set status = 'excluded', reason = 'Excluded by administrator', revision = excluded.revision, updated_at = now();
        end if;
        continue;
      end if;

      select i.status, i.ingestion_source, i.revision
        into v_item_status, v_item_source, v_item_revision
        from public.resource_ingestion_items i where i.source_url = v_url;

      v_existing_kind := null;
      v_existing_id := null;
      select 'paper', p.id into v_existing_kind, v_existing_id from public.previous_year_papers p where p.source_url = v_url limit 1;
      if v_existing_id is null then
        select 'material', m.id into v_existing_kind, v_existing_id from public.study_materials m where m.source_url = v_url limit 1;
      end if;
      if v_existing_id is null then
        select 'important_question', q.id into v_existing_kind, v_existing_id from public.important_questions q where q.source_url = v_url limit 1;
      end if;

      if v_existing_id is not null then
        v_known := v_known + 1;
        if not p_dry_run then
          insert into public.resource_ingestion_items (
            ingestion_source, revision, official_source_url, source_url, source_index_url, source_label, file_name, hint, expected_sha256,
            status, resource_kind, resource_id, last_attempt_at
          ) values (
            v_source, v_revision, v_official_url, v_url, left(v_candidate ->> 'indexUrl', 1000), left(coalesce(v_candidate ->> 'sourceLabel', ''), 240),
            left(coalesce(v_candidate ->> 'fileName', ''), 240), coalesce(v_candidate -> 'hint', '{}'::jsonb),
            nullif(v_candidate ->> 'expectedSha256', ''), 'published', v_existing_kind, v_existing_id, now()
          )
          on conflict (source_url) do update
            set status = 'published', resource_kind = excluded.resource_kind,
                resource_id = excluded.resource_id, updated_at = now();
        end if;
        continue;
      end if;

      if not p_dry_run then
        insert into public.resource_ingestion_items (
          ingestion_source, revision, official_source_url, source_url, source_index_url, source_label, file_name, hint, expected_sha256, status
        ) values (
          v_source, v_revision, v_official_url, v_url, left(v_candidate ->> 'indexUrl', 1000), left(coalesce(v_candidate ->> 'sourceLabel', ''), 240),
          left(coalesce(v_candidate ->> 'fileName', ''), 240), coalesce(v_candidate -> 'hint', '{}'::jsonb),
          nullif(v_candidate ->> 'expectedSha256', ''), 'discovered'
        )
        on conflict (source_url) do update
          set hint = excluded.hint,
              revision = excluded.revision,
              official_source_url = coalesce(excluded.official_source_url, public.resource_ingestion_items.official_source_url),
              source_label = coalesce(excluded.source_label, public.resource_ingestion_items.source_label),
              expected_sha256 = coalesce(excluded.expected_sha256, public.resource_ingestion_items.expected_sha256),
              status = case
                when p_force and public.resource_ingestion_items.status in ('quarantined', 'failed') then 'discovered'
                else public.resource_ingestion_items.status
              end,
              updated_at = now();
        v_new := v_new + 1;
      elsif v_item_status is null or v_item_status = 'discovered' or v_item_status = 'failed' then
        if (p_source is null or coalesce(v_item_source, v_source) = p_source)
           and (p_revision is null or coalesce(v_item_revision, v_revision) = p_revision) then
          v_new := v_new + 1;
        else
          v_known := v_known + 1;
        end if;
      else
        v_known := v_known + 1;
      end if;
    end loop;
  end if;

  if p_dry_run then
    with payload as (
      select distinct on (c.value ->> 'sourceUrl')
        null::uuid as id,
        c.value ->> 'source' as ingestion_source,
        coalesce(nullif(c.value ->> 'revision', ''), nullif(c.value -> 'hint' ->> 'revision', ''), '2021') as revision,
        nullif(c.value ->> 'officialSourceUrl', '') as official_source_url,
        c.value ->> 'sourceUrl' as source_url,
        c.value ->> 'indexUrl' as source_index_url,
        c.value ->> 'sourceLabel' as source_label,
        c.value ->> 'fileName' as file_name,
        coalesce(c.value -> 'hint', '{}'::jsonb) as hint,
        nullif(c.value ->> 'expectedSha256', '') as expected_sha256
      from jsonb_array_elements(coalesce(p_candidates, '[]'::jsonb)) c
      where public.ingestion_url_allowed(c.value ->> 'sourceUrl')
        and (c.value ->> 'source') in ('nss_pandalam', 'wptc_kayamkulam', 'polypmna_notes', 'sitttr_official')
        and (p_source is null or (c.value ->> 'source') = p_source)
        and (p_revision is null or coalesce(nullif(c.value ->> 'revision', ''), nullif(c.value -> 'hint' ->> 'revision', ''), '2021') = p_revision)
        and not exists (select 1 from public.resource_ingestion_exclusions x where x.source_url = c.value ->> 'sourceUrl')
        and not exists (select 1 from public.previous_year_papers p where p.source_url = c.value ->> 'sourceUrl')
        and not exists (select 1 from public.study_materials m where m.source_url = c.value ->> 'sourceUrl')
        and not exists (select 1 from public.important_questions q where q.source_url = c.value ->> 'sourceUrl')
        and not exists (
          select 1 from public.resource_ingestion_items i
          where i.source_url = c.value ->> 'sourceUrl'
            and i.status not in ('discovered', 'failed')
        )
    )
    select coalesce(jsonb_agg(to_jsonb(payload)), '[]'::jsonb) into v_pending from (select * from payload limit v_limit) payload;

    select jsonb_build_object(
      'discovered', (select count(*) from public.resource_ingestion_items i
        where i.status = 'discovered' and (p_source is null or i.ingestion_source = p_source) and (p_revision is null or i.revision = p_revision)),
      'published', (select count(*) from public.resource_ingestion_items i
        where i.status = 'published' and (p_source is null or i.ingestion_source = p_source) and (p_revision is null or i.revision = p_revision)),
      'queued_review', (select count(*) from public.resource_ingestion_items i
        where i.status = 'queued_review' and (p_source is null or i.ingestion_source = p_source) and (p_revision is null or i.revision = p_revision)),
      'duplicate', (select count(*) from public.resource_ingestion_items i
        where i.status = 'duplicate' and (p_source is null or i.ingestion_source = p_source) and (p_revision is null or i.revision = p_revision)),
      'quarantined', (select count(*) from public.resource_ingestion_items i
        where i.status = 'quarantined' and (p_source is null or i.ingestion_source = p_source) and (p_revision is null or i.revision = p_revision)),
      'excluded', (select count(*) from public.resource_ingestion_items i
        where i.status = 'excluded' and (p_source is null or i.ingestion_source = p_source) and (p_revision is null or i.revision = p_revision)),
      'remaining', greatest(0, jsonb_array_length(coalesce(p_candidates, '[]'::jsonb)) - v_known - v_excluded_now - v_invalid)
    ) into v_counts;
  else
    select coalesce(jsonb_agg(to_jsonb(q)), '[]'::jsonb) into v_pending
    from (
      select i.id, i.ingestion_source, i.revision, i.official_source_url, i.source_url, i.source_index_url, i.source_label, i.file_name, i.hint, i.expected_sha256
        from public.resource_ingestion_items i
       where (i.status = 'discovered' or (i.status = 'failed' and i.attempts < 3))
         and (p_source is null or i.ingestion_source = p_source)
         and (p_revision is null or i.revision = p_revision)
       order by i.created_at asc, i.source_url asc
       limit v_limit
    ) q;

    select jsonb_build_object(
      'discovered', count(*) filter (where i.status = 'discovered'),
      'published', count(*) filter (where i.status = 'published'),
      'queued_review', count(*) filter (where i.status = 'queued_review'),
      'duplicate', count(*) filter (where i.status = 'duplicate'),
      'quarantined', count(*) filter (where i.status = 'quarantined'),
      'excluded', count(*) filter (where i.status = 'excluded'),
      'remaining', count(*) filter (where i.status = 'discovered' or (i.status = 'failed' and i.attempts < 3))
    ) into v_counts
    from public.resource_ingestion_items i
    where (p_source is null or i.ingestion_source = p_source)
      and (p_revision is null or i.revision = p_revision);
  end if;

  return jsonb_build_object(
    'status', 'ok',
    'enabled', v_enabled,
    'mode', v_mode,
    'caller_is_admin', v_is_admin,
    'registered', v_new,
    'already_known', v_known,
    'excluded', v_excluded_now,
    'invalid', v_invalid,
    'pending', v_pending,
    'counts', v_counts
  );
end;
$$;

-- ------------------------------------------------------------------ commit ----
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
    v_academic_year := nullif(v_res ->> 'academicYear', '');
    v_page_count := greatest(1, least(2000, coalesce((v_res ->> 'pageCount')::integer, 1)));

    if v_hash is null or v_hash !~ '^[a-f0-9]{64}$' or v_size is null or v_size < 1 or v_size > 10485760 then
      raise exception 'invalid_file_metadata';
    end if;
    if v_dedup_key is null or position('|' || v_subject::text || '|' in v_dedup_key) = 0 then
      raise exception 'invalid_dedup_key';
    end if;

    -- Revision isolation: the subject row itself MUST belong to v_revision.
    select s.code into v_subject_code
      from public.subjects s
     where s.id = v_subject and s.is_active = true
       and s.course_id = v_course and s.semester_id = v_semester
       and s.revision = v_revision
       and (s.branch_id is null or s.branch_id = v_branch)
       and (v_branch is null or s.branch_id = v_branch);
    if not found then
      raise exception 'subject_mismatch';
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
          revision, subject_code_text, academic_year, exam_session, file_path, file_name, file_size, mime_type,
          file_hash, page_count, analysis, show_contributor
        ) values (
          v_submission_id, v_uid, v_title, v_description, v_material_type, v_course, v_branch, v_semester, v_subject,
          v_revision, v_subject_code, v_academic_year, left(coalesce(v_res ->> 'examSession', ''), 60),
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
        title, description, course_id, branch_id, semester_id, subject_id, revision, subject_code,
        exam_session, exam_year, exam_type, file_path, file_name, file_size, mime_type, page_count, file_hash,
        contributor_id, contributor_name, is_verified, is_published, approved_by,
        ingestion_source, source_url, official_source_url, source_index_url, dedup_key, synced_at
      ) values (
        v_title, v_description, v_course, v_branch, v_semester, v_subject, v_revision, v_subject_code,
        v_exam_session, v_exam_year, v_exam_type, v_path,
        left(coalesce(nullif(v_cand ->> 'fileName', ''), v_subject_code || '.pdf'), 240),
        v_size, 'application/pdf', v_page_count, v_hash,
        null, v_institution, true, true, v_uid,
        v_source, v_url, v_official_url, v_index_url, v_dedup_key, now()
      ) returning id into v_resource_id;
    elsif v_kind = 'important_question' then
      insert into public.important_questions (
        title, description, course_id, branch_id, semester_id, subject_id, revision, subject_code,
        academic_year, file_path, file_name, file_size, mime_type, page_count, file_hash,
        contributor_id, contributor_name, is_verified, is_published, approved_by,
        ingestion_source, source_url, official_source_url, source_index_url, dedup_key, synced_at
      ) values (
        v_title, v_description, v_course, v_branch, v_semester, v_subject, v_revision, v_subject_code,
        v_academic_year, v_path, left(coalesce(nullif(v_cand ->> 'fileName', ''), v_subject_code || '.pdf'), 240),
        v_size, 'application/pdf', v_page_count, v_hash,
        null, v_institution, true, true, v_uid,
        v_source, v_url, v_official_url, v_index_url, v_dedup_key, now()
      ) returning id into v_resource_id;
    else
      insert into public.study_materials (
        title, description, material_type, course_id, branch_id, semester_id, subject_id, revision, subject_code,
        academic_year, file_path, file_name, file_size, mime_type, page_count, file_hash,
        contributor_id, contributor_name, is_verified, is_published, approved_by,
        ingestion_source, source_url, official_source_url, source_index_url, dedup_key, synced_at
      ) values (
        v_title, v_description, v_material_type, v_course, v_branch, v_semester, v_subject, v_revision, v_subject_code,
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

-- ----------------------------------------------- submission approval (review) --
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
    select s.code into v_subject_code
      from public.subjects s
     where s.id = v_subject
       and s.semester_id = v_semester
       and s.course_id = v_course
       and s.revision = v_revision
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
      submission_id, title, description, course_id, branch_id, semester_id, subject_id, revision, subject_code,
      exam_session, exam_year, exam_type, file_path, file_name, file_size, mime_type, page_count, file_hash,
      contributor_id, contributor_name, approved_by,
      ingestion_source, source_url, official_source_url, source_index_url, dedup_key, synced_at
    ) values (
      v_sub.id, v_title, v_description, v_course, v_branch, v_semester, v_subject, v_revision, v_subject_code,
      left(v_exam_session, 60), v_exam_year, v_exam_type, p_public_file_path, v_sub.file_name, v_sub.file_size,
      coalesce(v_sub.mime_type, 'application/pdf'), v_sub.page_count, v_sub.file_hash,
      v_sub.user_id, v_contributor_name, v_admin,
      v_ing.ingestion_source, v_ing.source_url, v_official_url, v_ing.source_index_url, v_ing.dedup_key,
      case when v_ing.id is not null then now() else null end
    ) returning id into v_resource_id;

  elsif v_type = 'important_questions' then
    v_kind := 'important_question';
    insert into public.important_questions (
      submission_id, title, description, course_id, branch_id, semester_id, subject_id, revision, subject_code,
      academic_year, content, file_path, file_name, file_size, mime_type, page_count, file_hash,
      contributor_id, contributor_name, approved_by,
      ingestion_source, source_url, official_source_url, source_index_url, dedup_key, synced_at
    ) values (
      v_sub.id, v_title, v_description, v_course, v_branch, v_semester, v_subject, v_revision, v_subject_code,
      v_academic_year, v_sub.text_content, p_public_file_path, v_sub.file_name, v_sub.file_size,
      v_sub.mime_type, v_sub.page_count, v_sub.file_hash,
      v_sub.user_id, v_contributor_name, v_admin,
      v_ing.ingestion_source, v_ing.source_url, v_official_url, v_ing.source_index_url, v_ing.dedup_key,
      case when v_ing.id is not null then now() else null end
    ) returning id into v_resource_id;

  else
    v_kind := 'material';
    insert into public.study_materials (
      submission_id, title, description, material_type, course_id, branch_id, semester_id, subject_id, revision, subject_code,
      academic_year, file_path, file_name, file_size, mime_type, page_count, file_hash,
      contributor_id, contributor_name, approved_by,
      ingestion_source, source_url, official_source_url, source_index_url, dedup_key, synced_at
    ) values (
      v_sub.id, v_title, v_description, v_type, v_course, v_branch, v_semester, v_subject, v_revision, v_subject_code,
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

-- --------------------------------------------- duplicate hash (revision info) --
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
    ),
    'matched_revisions', (
      select coalesce(array_agg(distinct r.revision order by r.revision), array[]::text[])
      from (
        select revision from public.study_materials where file_hash = p_hash
        union all select revision from public.previous_year_papers where file_hash = p_hash
        union all select revision from public.important_questions where file_hash = p_hash
        union all select revision from public.student_submissions where file_hash = p_hash and status <> 'rejected'
      ) r
    )
  );
end;
$$;

-- ------------------------------------------------------------ global search ----
drop function if exists public.global_search(text, integer);

create function public.global_search(p_query text, p_limit integer default 20)
returns table (
  kind text,
  id uuid,
  title text,
  subtitle text,
  subject_code text,
  semester_number smallint,
  branch_name text,
  url text,
  created_at timestamptz,
  revision text
)
language sql stable security definer set search_path = ''
as $$
  with q as (select '%' || btrim(coalesce(p_query, '')) || '%' as pat)
  select * from (
    select 'material'::text as kind, m.id, m.title, coalesce(m.description, '') as subtitle,
           m.subject_code, s.number as semester_number, b.name as branch_name,
           '/materials/' || m.id::text as url, m.created_at, m.revision
      from public.study_materials m
      left join public.semesters s on s.id = m.semester_id
      left join public.branches b on b.id = m.branch_id, q
     where m.is_published
       and (m.title ilike q.pat or m.description ilike q.pat or m.subject_code ilike q.pat or m.revision ilike q.pat)
    union all
    select 'paper', p.id, p.title, coalesce(p.description, ''), p.subject_code, s.number, b.name,
           '/question-papers/' || p.id::text, p.created_at, p.revision
      from public.previous_year_papers p
      left join public.semesters s on s.id = p.semester_id
      left join public.branches b on b.id = p.branch_id, q
     where p.is_published
       and (p.title ilike q.pat or p.description ilike q.pat or p.subject_code ilike q.pat or p.revision ilike q.pat)
    union all
    select 'important_question', i.id, i.title, coalesce(i.description, ''), i.subject_code, s.number, b.name,
           '/important-questions/' || i.id::text, i.created_at, i.revision
      from public.important_questions i
      left join public.semesters s on s.id = i.semester_id
      left join public.branches b on b.id = i.branch_id, q
     where i.is_published
       and (i.title ilike q.pat or i.description ilike q.pat or i.subject_code ilike q.pat or i.revision ilike q.pat)
    union all
    select 'video', v.id, v.title, coalesce(v.description, ''), null::text, s.number, b.name,
           '/videos/' || v.id::text, v.created_at, sub.revision
      from public.educational_videos v
      left join public.semesters s on s.id = v.semester_id
      left join public.branches b on b.id = v.branch_id
      left join public.subjects sub on sub.id = v.subject_id, q
     where v.status = 'approved'
       and (v.title ilike q.pat or v.description ilike q.pat)
    union all
    select 'notification', n.id, n.title, left(coalesce(n.body, ''), 160), null::text, null::smallint, null::text,
           '/notifications/' || n.id::text, n.created_at, null::text
      from public.university_notifications n, q
     where n.status = 'approved'
       and (n.title ilike q.pat or n.body ilike q.pat or n.reference_no ilike q.pat)
    union all
    select 'doubt', d.id, d.title, left(d.body, 160), null::text, s.number, b.name,
           '/doubts/' || d.id::text, d.created_at, sub.revision
      from public.doubt_questions d
      left join public.semesters s on s.id = d.semester_id
      left join public.branches b on b.id = d.branch_id
      left join public.subjects sub on sub.id = d.subject_id, q
     where auth.uid() is not null and not d.is_hidden
       and (d.title ilike q.pat or d.body ilike q.pat)
  ) r
  order by created_at desc
  limit greatest(1, least(coalesce(p_limit, 20), 50));
$$;

-- ------------------------------------------------------------------- grants ----
revoke all on function
  public.resource_ingestion_status(text),
  public.resource_ingestion_plan(jsonb, integer, boolean, boolean, text, text, text),
  public.resource_ingestion_commit(jsonb, jsonb, text)
from public, anon, authenticated;

grant execute on function
  public.resource_ingestion_status(text),
  public.resource_ingestion_plan(jsonb, integer, boolean, boolean, text, text, text),
  public.resource_ingestion_commit(jsonb, jsonb, text)
to anon, authenticated;

grant execute on function
  public.admin_approve_submission(uuid, jsonb, text)
to authenticated;

grant execute on function public.global_search(text, integer) to anon, authenticated;
grant execute on function public.check_duplicate_hash(text) to authenticated;
