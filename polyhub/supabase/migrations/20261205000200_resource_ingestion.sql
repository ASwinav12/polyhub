-- ============================================================================
-- PolyHub 0014: verified educational resource ingestion
--
-- 1. Adds provenance + deduplication metadata to study_materials,
--    previous_year_papers and important_questions, with partial unique indexes
--    on (ingestion_source, source_url), file_hash and dedup_key. Existing
--    student-uploaded rows (all provenance columns NULL) are unaffected.
-- 2. Adds a durable discovery/quarantine queue (resource_ingestion_items),
--    run history (resource_ingestion_runs) and admin exclusions
--    (resource_ingestion_exclusions). All three are admin-read-only under RLS;
--    writes happen only inside SECURITY DEFINER RPCs.
-- 3. No service-role key is introduced. Callers authenticate with an admin
--    session (required for storage uploads and live commits) or the existing
--    hashed CRON_SECRET in notification_sync_auth (dry-run / discovery only).
-- 4. Concurrent plan/commit calls share one advisory lock, re-validate every
--    URL/hash/path in SQL, adopt matching manual rows without touching their
--    is_published flag, and record exclusions when admins delete or reject an
--    ingested item so re-runs never resurrect moderated content.
-- ============================================================================

-- ------------------------------------------------------- provenance columns ----
do $$
declare
  t text;
begin
  foreach t in array array['study_materials', 'previous_year_papers', 'important_questions'] loop
    execute format('alter table public.%I add column if not exists ingestion_source text', t);
    execute format('alter table public.%I add column if not exists source_url text', t);
    execute format('alter table public.%I add column if not exists source_index_url text', t);
    execute format('alter table public.%I add column if not exists dedup_key text', t);
    execute format('alter table public.%I add column if not exists synced_at timestamptz', t);
  end loop;
end;
$$;

create unique index if not exists materials_ing_source_url_uidx
  on public.study_materials (ingestion_source, source_url) where source_url is not null;
create unique index if not exists materials_ing_file_hash_uidx
  on public.study_materials (file_hash) where file_hash is not null;
create unique index if not exists materials_ing_dedup_key_uidx
  on public.study_materials (dedup_key) where dedup_key is not null;

create unique index if not exists papers_ing_source_url_uidx
  on public.previous_year_papers (ingestion_source, source_url) where source_url is not null;
create unique index if not exists papers_ing_file_hash_uidx
  on public.previous_year_papers (file_hash) where file_hash is not null;
create unique index if not exists papers_ing_dedup_key_uidx
  on public.previous_year_papers (dedup_key) where dedup_key is not null;

create unique index if not exists iq_ing_source_url_uidx
  on public.important_questions (ingestion_source, source_url) where source_url is not null;
create unique index if not exists iq_ing_file_hash_uidx
  on public.important_questions (file_hash) where file_hash is not null;
create unique index if not exists iq_ing_dedup_key_uidx
  on public.important_questions (dedup_key) where dedup_key is not null;

-- --------------------------------------------------------------- queue tables ----
create table if not exists public.resource_ingestion_runs (
  id uuid primary key default gen_random_uuid(),
  status text not null check (status in ('success', 'partial', 'failed', 'locked', 'dry_run')),
  trigger_source text not null check (trigger_source in ('cron', 'admin', 'external', 'cli')),
  actor_id uuid references public.profiles(id) on delete set null,
  started_at timestamptz not null,
  finished_at timestamptz not null default now(),
  duration_ms integer check (duration_ms is null or duration_ms >= 0),
  dry_run boolean not null default false,
  source_filter text,
  discovered_count integer not null default 0,
  examined_count integer not null default 0,
  inserted_count integer not null default 0,
  queued_count integer not null default 0,
  duplicate_count integer not null default 0,
  quarantined_count integer not null default 0,
  excluded_count integer not null default 0,
  failed_count integer not null default 0,
  remaining_count integer not null default 0,
  error_code text,
  error_message text,
  details jsonb not null default '{}'::jsonb
);

create index if not exists resource_ingestion_runs_started_idx
  on public.resource_ingestion_runs (started_at desc);

create table if not exists public.resource_ingestion_items (
  id uuid primary key default gen_random_uuid(),
  ingestion_source text not null check (ingestion_source in ('nss_pandalam', 'wptc_kayamkulam', 'polypmna_notes')),
  source_url text not null unique check (char_length(source_url) <= 1000),
  source_index_url text,
  source_label text,
  file_name text,
  hint jsonb not null default '{}'::jsonb,
  expected_sha256 text check (expected_sha256 is null or expected_sha256 ~ '^[a-f0-9]{64}$'),
  status text not null default 'discovered'
    check (status in ('discovered', 'published', 'queued_review', 'duplicate', 'excluded', 'quarantined', 'failed')),
  resource_kind text check (resource_kind is null or resource_kind in ('material', 'paper', 'important_question')),
  resource_id uuid,
  submission_id uuid references public.student_submissions(id) on delete set null,
  subject_code text,
  title text,
  file_hash text check (file_hash is null or file_hash ~ '^[a-f0-9]{64}$'),
  dedup_key text,
  reason text,
  details jsonb not null default '{}'::jsonb,
  attempts integer not null default 0,
  last_attempt_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists resource_ingestion_items_status_idx
  on public.resource_ingestion_items (status, created_at);
create index if not exists resource_ingestion_items_hash_idx
  on public.resource_ingestion_items (file_hash) where file_hash is not null;
create index if not exists resource_ingestion_items_dedup_idx
  on public.resource_ingestion_items (dedup_key) where dedup_key is not null;

create table if not exists public.resource_ingestion_exclusions (
  id uuid primary key default gen_random_uuid(),
  ingestion_source text,
  source_url text,
  file_hash text,
  dedup_key text,
  kind text,
  title text,
  reason text,
  excluded_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  constraint resource_ingestion_exclusions_has_key check (
    source_url is not null or file_hash is not null or dedup_key is not null
  )
);

create unique index if not exists resource_ingestion_exclusions_key_uidx
  on public.resource_ingestion_exclusions (
    coalesce(source_url, ''), coalesce(file_hash, ''), coalesce(dedup_key, '')
  );

alter table public.resource_ingestion_runs enable row level security;
alter table public.resource_ingestion_items enable row level security;
alter table public.resource_ingestion_exclusions enable row level security;

revoke all on public.resource_ingestion_runs from public, anon, authenticated;
revoke all on public.resource_ingestion_items from public, anon, authenticated;
revoke all on public.resource_ingestion_exclusions from public, anon, authenticated;

grant select on public.resource_ingestion_runs to authenticated;
grant select on public.resource_ingestion_items to authenticated;
grant select, delete on public.resource_ingestion_exclusions to authenticated;

drop policy if exists resource_ingestion_runs_read on public.resource_ingestion_runs;
create policy resource_ingestion_runs_read on public.resource_ingestion_runs
  for select to authenticated using ((select public.is_admin()));

drop policy if exists resource_ingestion_items_read on public.resource_ingestion_items;
create policy resource_ingestion_items_read on public.resource_ingestion_items
  for select to authenticated using ((select public.is_admin()));

drop policy if exists resource_ingestion_exclusions_read on public.resource_ingestion_exclusions;
create policy resource_ingestion_exclusions_read on public.resource_ingestion_exclusions
  for select to authenticated using ((select public.is_admin()));

drop policy if exists resource_ingestion_exclusions_delete on public.resource_ingestion_exclusions;
create policy resource_ingestion_exclusions_delete on public.resource_ingestion_exclusions
  for delete to authenticated using ((select public.is_admin()));

-- --------------------------------------------------------------- app_settings ----
insert into public.app_settings (key, value, description) values
  ('ingestion.enabled', 'true'::jsonb, 'Allow scheduled educational resource ingestion runs'),
  ('ingestion.mode', '"auto_publish"'::jsonb, 'auto_publish stores verified PDFs in materials; review queues them in student_submissions'),
  ('ingestion.cooldown_minutes', '60'::jsonb, 'Minimum minutes between scheduled resource ingestion runs'),
  ('ingestion.batch_size', '4'::jsonb, 'Maximum PDFs downloaded per ingestion batch (1-8)')
on conflict (key) do nothing;

-- ----------------------------------------------------------- internal helpers ----
-- Server-side allowlist mirror: client-supplied URLs are never trusted.
create or replace function public.ingestion_url_allowed(p_url text)
returns boolean
language plpgsql immutable set search_path = ''
as $$
declare
  v_host text;
  v_path text;
begin
  if p_url is null or char_length(p_url) > 1000 then
    return false;
  end if;
  if p_url !~ '^https://[A-Za-z0-9.-]+(?::443)?/[A-Za-z0-9/._~%()+-]*(?:\?[A-Za-z0-9=&%._+:-]*)?$' then
    return false;
  end if;
  v_host := lower(substring(p_url from '^https://([^/:?#]+)'));
  v_path := substring(p_url from '^https://[^/]+(/[^?#]*)');
  if v_host in ('nsspolytechnic.ac.in', 'www.nsspolytechnic.ac.in') then
    return v_path = '/questions.php' or v_path like '/pdf/questions/%';
  elsif v_host in ('wptckylm.org', 'www.wptckylm.org') then
    return v_path in ('/prevQuestions.php', '/PrintQues.php', '/frmprevQuestions.php') or v_path like '/QP/%';
  elsif v_host = 'raw.githubusercontent.com' then
    return v_path ~ '^/nandurpm/poly-pmna-pdf-files/[a-f0-9]{40}/notes/2021/[A-Za-z0-9._-]+/v[0-9]+/[A-Za-z0-9._-]+\.pdf$';
  elsif v_host = 'api.github.com' then
    return v_path like '/repos/nandurpm/poly-pmna-pdf-files/contents/%';
  end if;
  return false;
end;
$$;

create or replace function public.ingestion_norm_text(p_value text)
returns text
language sql immutable set search_path = ''
as $$
  select btrim(regexp_replace(lower(coalesce(p_value, '')), '[^a-z0-9]+', ' ', 'g'));
$$;

-- Internal ingestion batches bypass the student 10/hour submission cap when
-- queuing into review mode; hash dedup and path rules still apply.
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

  new.status := 'pending';
  new.reviewed_by := null;
  new.reviewed_at := null;
  new.admin_note := null;
  new.published_kind := null;
  new.published_id := null;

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

  if not public.is_internal() then
    perform public.assert_rate_limit('submission', 10, 3600);
  end if;
  return new;
end;
$$;

-- ------------------------------------------------------------------- status ----
create or replace function public.resource_ingestion_status(p_sync_secret text default null)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_is_admin boolean := public.is_admin();
  v_settings jsonb;
  v_counts jsonb;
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
    'excluded_total', (select count(*) from public.resource_ingestion_exclusions),
    'runs', coalesce((
      select jsonb_agg(to_jsonb(r)) from (
        select * from public.resource_ingestion_runs order by started_at desc limit 10
      ) r
    ), '[]'::jsonb),
    'quarantined', coalesce((
      select jsonb_agg(to_jsonb(q)) from (
        select id, ingestion_source, source_url, source_label, subject_code, title, reason, attempts, updated_at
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

-- ---------------------------------------------------------------------- plan ----
create or replace function public.resource_ingestion_plan(
  p_candidates jsonb,
  p_limit integer default null,
  p_dry_run boolean default false,
  p_force boolean default false,
  p_sync_secret text default null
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
  v_invalid integer := 0;
  v_new integer := 0;
  v_known integer := 0;
  v_excluded_now integer := 0;
  v_existing_kind text;
  v_existing_id uuid;
  v_item_status text;
  v_pending jsonb;
  v_counts jsonb;
begin
  if not v_is_admin and not public.notification_sync_secret_matches(p_sync_secret) then
    raise exception 'forbidden';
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

  -- Storage RLS allows writes to materials/submissions only for an admin JWT.
  -- Without a service-role key (by design), bearer-only callers may dry-run.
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
    if jsonb_array_length(p_candidates) > 600 then
      raise exception 'invalid_payload';
    end if;
    for v_candidate in select value from jsonb_array_elements(p_candidates) loop
      v_url := nullif(btrim(v_candidate ->> 'sourceUrl'), '');
      v_source := nullif(btrim(v_candidate ->> 'source'), '');
      if v_url is null or v_source not in ('nss_pandalam', 'wptc_kayamkulam', 'polypmna_notes')
         or not public.ingestion_url_allowed(v_url)
         or not public.ingestion_url_allowed(nullif(btrim(v_candidate ->> 'indexUrl'), '')) then
        v_invalid := v_invalid + 1;
        continue;
      end if;

      if exists (select 1 from public.resource_ingestion_exclusions x where x.source_url = v_url) then
        v_excluded_now := v_excluded_now + 1;
        if not p_dry_run then
          insert into public.resource_ingestion_items (
            ingestion_source, source_url, source_index_url, source_label, file_name, hint, expected_sha256,
            status, reason, last_attempt_at
          ) values (
            v_source, v_url, left(v_candidate ->> 'indexUrl', 1000), left(coalesce(v_candidate ->> 'sourceLabel', ''), 240),
            left(coalesce(v_candidate ->> 'fileName', ''), 240), coalesce(v_candidate -> 'hint', '{}'::jsonb),
            nullif(v_candidate ->> 'expectedSha256', ''), 'excluded', 'Excluded by administrator', now()
          )
          on conflict (source_url) do update
            set status = 'excluded', reason = 'Excluded by administrator', updated_at = now();
        end if;
        continue;
      end if;

      select i.status into v_item_status from public.resource_ingestion_items i where i.source_url = v_url;

      v_existing_kind := null;
      v_existing_id := null;
      select 'paper', p.id into v_existing_kind, v_existing_id
        from public.previous_year_papers p where p.source_url = v_url limit 1;
      if v_existing_id is null then
        select 'material', m.id into v_existing_kind, v_existing_id
          from public.study_materials m where m.source_url = v_url limit 1;
      end if;
      if v_existing_id is null then
        select 'important_question', q.id into v_existing_kind, v_existing_id
          from public.important_questions q where q.source_url = v_url limit 1;
      end if;

      if v_existing_id is not null then
        v_known := v_known + 1;
        if not p_dry_run then
          insert into public.resource_ingestion_items (
            ingestion_source, source_url, source_index_url, source_label, file_name, hint, expected_sha256,
            status, resource_kind, resource_id, last_attempt_at
          ) values (
            v_source, v_url, left(v_candidate ->> 'indexUrl', 1000), left(coalesce(v_candidate ->> 'sourceLabel', ''), 240),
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
          ingestion_source, source_url, source_index_url, source_label, file_name, hint, expected_sha256, status
        ) values (
          v_source, v_url, left(v_candidate ->> 'indexUrl', 1000), left(coalesce(v_candidate ->> 'sourceLabel', ''), 240),
          left(coalesce(v_candidate ->> 'fileName', ''), 240), coalesce(v_candidate -> 'hint', '{}'::jsonb),
          nullif(v_candidate ->> 'expectedSha256', ''), 'discovered'
        )
        on conflict (source_url) do update
          set hint = excluded.hint,
              source_label = coalesce(excluded.source_label, public.resource_ingestion_items.source_label),
              expected_sha256 = coalesce(excluded.expected_sha256, public.resource_ingestion_items.expected_sha256),
              status = case
                when p_force and public.resource_ingestion_items.status in ('quarantined', 'failed') then 'discovered'
                else public.resource_ingestion_items.status
              end,
              updated_at = now();
        v_new := v_new + 1;
      elsif v_item_status is null or v_item_status = 'discovered' or (v_item_status = 'failed') then
        v_new := v_new + 1;
      else
        v_known := v_known + 1;
      end if;
    end loop;
  end if;

  if p_dry_run then
    -- Read-only dry run: return unseen candidates from this payload plus any
    -- already-discovered queue items, without persisting anything.
    with payload as (
      select distinct on (c.value ->> 'sourceUrl')
        null::uuid as id,
        c.value ->> 'source' as ingestion_source,
        c.value ->> 'sourceUrl' as source_url,
        c.value ->> 'indexUrl' as source_index_url,
        c.value ->> 'sourceLabel' as source_label,
        c.value ->> 'fileName' as file_name,
        coalesce(c.value -> 'hint', '{}'::jsonb) as hint,
        nullif(c.value ->> 'expectedSha256', '') as expected_sha256
      from jsonb_array_elements(coalesce(p_candidates, '[]'::jsonb)) c
      where public.ingestion_url_allowed(c.value ->> 'sourceUrl')
        and (c.value ->> 'source') in ('nss_pandalam', 'wptc_kayamkulam', 'polypmna_notes')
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
      'discovered', (select count(*) from public.resource_ingestion_items where status = 'discovered'),
      'published', (select count(*) from public.resource_ingestion_items where status = 'published'),
      'queued_review', (select count(*) from public.resource_ingestion_items where status = 'queued_review'),
      'duplicate', (select count(*) from public.resource_ingestion_items where status = 'duplicate'),
      'quarantined', (select count(*) from public.resource_ingestion_items where status = 'quarantined'),
      'excluded', (select count(*) from public.resource_ingestion_items where status = 'excluded'),
      'remaining', greatest(0, jsonb_array_length(coalesce(p_candidates, '[]'::jsonb)) - v_known - v_excluded_now - v_invalid)
    ) into v_counts;
  else
    select coalesce(jsonb_agg(to_jsonb(q)), '[]'::jsonb) into v_pending
    from (
      select i.id, i.ingestion_source, i.source_url, i.source_index_url, i.source_label, i.file_name, i.hint, i.expected_sha256
        from public.resource_ingestion_items i
       where i.status = 'discovered' or (i.status = 'failed' and i.attempts < 3)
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
    from public.resource_ingestion_items i;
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

-- -------------------------------------------------------------------- commit ----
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
  v_resource_id uuid;
  v_submission_id uuid;
  v_institution text;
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
    -- Bearer callers may only record failed upstream discovery attempts.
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
    v_hash := nullif(lower(v_item ->> 'fileHash'), '');
    v_size := nullif(v_item ->> 'fileSize', '')::bigint;
    v_reason := nullif(left(coalesce(v_item ->> 'reason', ''), 500), '');
    v_dedup_key := nullif(v_res ->> 'dedupKey', '');
    v_existing_id := null;
    v_existing_kind := null;
    v_resource_id := null;
    v_submission_id := null;

    if v_url is null or v_source not in ('nss_pandalam', 'wptc_kayamkulam', 'polypmna_notes')
       or not public.ingestion_url_allowed(v_url) then
      v_failed := v_failed + 1;
      continue;
    end if;

    v_institution := case v_source
      when 'nss_pandalam' then 'NSS Polytechnic, Pandalam'
      when 'wptc_kayamkulam' then 'WPTC Kayamkulam'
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
          ingestion_source, source_url, source_index_url, source_label, file_name, hint,
          status, reason, subject_code, file_hash, attempts, last_attempt_at
        ) values (
          v_source, v_url, v_index_url, left(coalesce(v_cand ->> 'sourceLabel', ''), 240),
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

    select s.code into v_subject_code
      from public.subjects s
     where s.id = v_subject and s.is_active = true
       and s.course_id = v_course and s.semester_id = v_semester
       and (s.branch_id is null or s.branch_id = v_branch)
       and (v_branch is null or s.branch_id = v_branch);
    if not found then
      raise exception 'subject_mismatch';
    end if;

    -- Cross-table hash check + per-table source_url / dedup / normalised metadata.
    select 'paper', p.id into v_existing_kind, v_existing_id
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
      select 'material', m.id into v_existing_kind, v_existing_id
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
      select 'important_question', q.id into v_existing_kind, v_existing_id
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
      -- Adopt provenance onto an existing/manual row without ever changing its
      -- moderation state (is_published / is_verified stay untouched).
      begin
        if v_existing_kind = 'paper' then
          update public.previous_year_papers
             set ingestion_source = coalesce(ingestion_source, v_source),
                 source_url = coalesce(source_url, v_url),
                 source_index_url = coalesce(source_index_url, v_index_url),
                 file_hash = coalesce(file_hash, v_hash),
                 dedup_key = coalesce(dedup_key, case when v_existing_kind = v_kind then v_dedup_key else null end),
                 synced_at = coalesce(synced_at, now())
           where id = v_existing_id;
        elsif v_existing_kind = 'material' then
          update public.study_materials
             set ingestion_source = coalesce(ingestion_source, v_source),
                 source_url = coalesce(source_url, v_url),
                 source_index_url = coalesce(source_index_url, v_index_url),
                 file_hash = coalesce(file_hash, v_hash),
                 dedup_key = coalesce(dedup_key, case when v_existing_kind = v_kind then v_dedup_key else null end),
                 synced_at = coalesce(synced_at, now())
           where id = v_existing_id;
        else
          update public.important_questions
             set ingestion_source = coalesce(ingestion_source, v_source),
                 source_url = coalesce(source_url, v_url),
                 source_index_url = coalesce(source_index_url, v_index_url),
                 file_hash = coalesce(file_hash, v_hash),
                 dedup_key = coalesce(dedup_key, case when v_existing_kind = v_kind then v_dedup_key else null end),
                 synced_at = coalesce(synced_at, now())
           where id = v_existing_id;
        end if;
      exception when unique_violation then
        -- Another row already holds one of the unique provenance keys; keep both intact.
        null;
      end;

      v_duplicate := v_duplicate + 1;
      update public.resource_ingestion_items
         set status = 'duplicate', resource_kind = v_existing_kind, resource_id = v_existing_id,
             reason = 'Matched existing library record by hash or normalised metadata',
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
          subject_code_text, academic_year, exam_session, file_path, file_name, file_size, mime_type,
          file_hash, page_count, analysis, show_contributor
        ) values (
          v_submission_id, v_uid, v_title, v_description, v_material_type, v_course, v_branch, v_semester, v_subject,
          v_subject_code, v_academic_year, left(coalesce(v_res ->> 'examSession', ''), 60),
          v_path, left(coalesce(nullif(v_cand ->> 'fileName', ''), v_subject_code || '.pdf'), 240),
          v_size, 'application/pdf', v_hash, v_page_count,
          jsonb_build_object('ingested_from', v_url, 'dedup_key', v_dedup_key, 'reasons', coalesce(v_res -> 'reasons', '[]'::jsonb)),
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
                 file_hash = v_hash, dedup_key = v_dedup_key, attempts = attempts + 1,
                 last_attempt_at = now(), updated_at = now()
           where source_url = v_url;
          v_results := v_results || jsonb_build_array(jsonb_build_object('source_url', v_url, 'outcome', 'duplicate'));
          continue;
      end;

      v_queued := v_queued + 1;
      update public.resource_ingestion_items
         set status = 'queued_review', submission_id = v_submission_id, resource_kind = v_kind,
             subject_code = v_subject_code, title = v_title, file_hash = v_hash, dedup_key = v_dedup_key,
             reason = 'Queued for admin verification', attempts = attempts + 1, last_attempt_at = now(), updated_at = now()
       where source_url = v_url;
      v_results := v_results || jsonb_build_array(jsonb_build_object(
        'source_url', v_url, 'outcome', 'queued_review', 'submission_id', v_submission_id
      ));
      continue;
    end if;

    -- auto_publish
    if v_bucket <> 'materials' or v_path !~ '^[0-9]{4}/[0-9a-fA-F-]{36}\.pdf$' then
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
        title, description, course_id, branch_id, semester_id, subject_id, subject_code,
        exam_session, exam_year, exam_type, file_path, file_name, file_size, mime_type, page_count, file_hash,
        contributor_id, contributor_name, is_verified, is_published, approved_by,
        ingestion_source, source_url, source_index_url, dedup_key, synced_at
      ) values (
        v_title, v_description, v_course, v_branch, v_semester, v_subject, v_subject_code,
        v_exam_session, v_exam_year, v_exam_type, v_path,
        left(coalesce(nullif(v_cand ->> 'fileName', ''), v_subject_code || '.pdf'), 240),
        v_size, 'application/pdf', v_page_count, v_hash,
        null, v_institution, true, true, v_uid,
        v_source, v_url, v_index_url, v_dedup_key, now()
      ) returning id into v_resource_id;
    elsif v_kind = 'important_question' then
      insert into public.important_questions (
        title, description, course_id, branch_id, semester_id, subject_id, subject_code,
        academic_year, file_path, file_name, file_size, mime_type, page_count, file_hash,
        contributor_id, contributor_name, is_verified, is_published, approved_by,
        ingestion_source, source_url, source_index_url, dedup_key, synced_at
      ) values (
        v_title, v_description, v_course, v_branch, v_semester, v_subject, v_subject_code,
        v_academic_year, v_path, left(coalesce(nullif(v_cand ->> 'fileName', ''), v_subject_code || '.pdf'), 240),
        v_size, 'application/pdf', v_page_count, v_hash,
        null, v_institution, true, true, v_uid,
        v_source, v_url, v_index_url, v_dedup_key, now()
      ) returning id into v_resource_id;
    else
      insert into public.study_materials (
        title, description, material_type, course_id, branch_id, semester_id, subject_id, subject_code,
        academic_year, file_path, file_name, file_size, mime_type, page_count, file_hash,
        contributor_id, contributor_name, is_verified, is_published, approved_by,
        ingestion_source, source_url, source_index_url, dedup_key, synced_at
      ) values (
        v_title, v_description, v_material_type, v_course, v_branch, v_semester, v_subject, v_subject_code,
        v_academic_year, v_path, left(coalesce(nullif(v_cand ->> 'fileName', ''), v_subject_code || '.pdf'), 240),
        v_size, 'application/pdf', v_page_count, v_hash,
        null, v_institution, true, true, v_uid,
        v_source, v_url, v_index_url, v_dedup_key, now()
      ) returning id into v_resource_id;
    end if;

    v_inserted := v_inserted + 1;
    update public.resource_ingestion_items
       set status = 'published', resource_kind = v_kind, resource_id = v_resource_id,
           subject_code = v_subject_code, title = v_title, file_hash = v_hash, dedup_key = v_dedup_key,
           reason = null, attempts = attempts + 1, last_attempt_at = now(), updated_at = now()
     where source_url = v_url;

    insert into public.moderation_logs (actor_id, action, target_type, target_id, details)
    values (
      v_uid, 'resource_ingested', v_kind, v_resource_id,
      jsonb_build_object('source', v_source, 'source_url', v_url, 'file_hash', v_hash, 'dedup_key', v_dedup_key)
    );

    v_results := v_results || jsonb_build_array(jsonb_build_object(
      'source_url', v_url, 'outcome', 'published', 'kind', v_kind, 'resource_id', v_resource_id
    ));
  end loop;

  select count(*) into v_remaining
    from public.resource_ingestion_items i
   where i.status = 'discovered' or (i.status = 'failed' and i.attempts < 3);

  v_run_status := case
    when coalesce(p_run ->> 'error_code', '') <> '' and v_inserted = 0 and v_queued = 0 then 'failed'
    when v_failed > 0 or v_quarantined > 0 or coalesce(p_run ->> 'error_code', '') <> '' then 'partial'
    else 'success'
  end;

  insert into public.resource_ingestion_runs (
    status, trigger_source, actor_id, started_at, finished_at, duration_ms, dry_run, source_filter,
    discovered_count, examined_count, inserted_count, queued_count, duplicate_count,
    quarantined_count, excluded_count, failed_count, remaining_count, error_code, error_message, details
  ) values (
    v_run_status, v_trigger, v_uid, v_started, now(),
    greatest(0, floor(extract(epoch from (now() - v_started)) * 1000))::integer,
    false, nullif(left(coalesce(p_run ->> 'source_filter', ''), 60), ''),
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

-- Allow an admin to re-try a previously excluded or quarantined URL.
create or replace function public.admin_allow_resource_ingestion(
  p_exclusion_id uuid default null,
  p_item_id uuid default null
)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_url text;
begin
  if not public.is_admin() then
    raise exception 'forbidden';
  end if;
  perform set_config('polyhub.internal', 'on', true);

  if p_exclusion_id is not null then
    delete from public.resource_ingestion_exclusions where id = p_exclusion_id returning source_url into v_url;
    if v_url is not null then
      update public.resource_ingestion_items
         set status = 'discovered', reason = null, attempts = 0, updated_at = now()
       where source_url = v_url and status = 'excluded';
    end if;
  elsif p_item_id is not null then
    delete from public.resource_ingestion_exclusions x
     using public.resource_ingestion_items i
     where i.id = p_item_id and x.source_url = i.source_url;
    update public.resource_ingestion_items
       set status = 'discovered', reason = null, attempts = 0, updated_at = now()
     where id = p_item_id and status in ('quarantined', 'failed', 'excluded');
  end if;

  insert into public.moderation_logs (actor_id, action, target_type, target_id, details)
  values (auth.uid(), 'resource_ingestion_allowed', 'material', coalesce(p_item_id, p_exclusion_id),
          jsonb_build_object('exclusion_id', p_exclusion_id, 'item_id', p_item_id));
end;
$$;

-- Exclude deleted ingested resources so scheduled runs never resurrect them.
-- Also propagates provenance when review-queue submissions are approved/rejected.
create or replace function public.admin_moderate_content(
  p_target_type text,
  p_target_id uuid,
  p_action text,
  p_reason text default null
)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_notif_source text;
  v_notif_ext text;
  v_notif_title text;
  v_ing_source text;
  v_ing_url text;
  v_ing_hash text;
  v_ing_dedup text;
  v_ing_title text;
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
      elsif p_action = 'lock' then
        update public.chat_messages set is_locked = true where id = p_target_id;
      elsif p_action = 'unlock' then
        update public.chat_messages set is_locked = false where id = p_target_id;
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
        delete from public.notification_sync_exclusions x
         using public.university_notifications n
         where n.id = p_target_id
           and n.external_id is not null
           and x.source_name = n.source_name
           and x.external_id = n.external_id;
        update public.university_notifications
           set status = 'approved', is_official = true, verified_by = auth.uid(), verified_at = now(), admin_note = null
         where id = p_target_id;
      elsif p_action = 'delete' then
        select n.source_name, n.external_id, n.title
          into v_notif_source, v_notif_ext, v_notif_title
          from public.university_notifications n
         where n.id = p_target_id;
        if v_notif_ext is not null then
          insert into public.notification_sync_exclusions (source_name, external_id, title, reason, excluded_by)
          values (v_notif_source, v_notif_ext, left(v_notif_title, 240), coalesce(p_reason, 'Deleted by administrator'), auth.uid())
          on conflict (source_name, external_id) do nothing;
        end if;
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
        select m.ingestion_source, m.source_url, m.file_hash, m.dedup_key, m.title
          into v_ing_source, v_ing_url, v_ing_hash, v_ing_dedup, v_ing_title
          from public.study_materials m where m.id = p_target_id;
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
        select p.ingestion_source, p.source_url, p.file_hash, p.dedup_key, p.title
          into v_ing_source, v_ing_url, v_ing_hash, v_ing_dedup, v_ing_title
          from public.previous_year_papers p where p.id = p_target_id;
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
        select q.ingestion_source, q.source_url, q.file_hash, q.dedup_key, q.title
          into v_ing_source, v_ing_url, v_ing_hash, v_ing_dedup, v_ing_title
          from public.important_questions q where q.id = p_target_id;
        delete from public.important_questions where id = p_target_id;
      else
        raise exception 'invalid_action';
      end if;
  end case;

  if not found then
    raise exception 'content_not_found';
  end if;

  if p_action = 'delete'
     and p_target_type in ('material', 'paper', 'important_question')
     and (v_ing_url is not null or v_ing_hash is not null or v_ing_dedup is not null) then
    insert into public.resource_ingestion_exclusions (
      ingestion_source, source_url, file_hash, dedup_key, kind, title, reason, excluded_by
    ) values (
      v_ing_source, v_ing_url, v_ing_hash, v_ing_dedup, p_target_type,
      left(coalesce(v_ing_title, ''), 160), coalesce(p_reason, 'Deleted by administrator'), auth.uid()
    ) on conflict do nothing;

    update public.resource_ingestion_items
       set status = 'excluded', reason = coalesce(p_reason, 'Deleted by administrator'), updated_at = now()
     where (v_ing_url is not null and source_url = v_ing_url)
        or (v_ing_dedup is not null and dedup_key = v_ing_dedup);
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

-- Wrap submission approval/rejection so review-mode ingestion items inherit
-- provenance on publish, or become excluded on reject.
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
  if v_ing.id is not null then
    v_provenance := jsonb_build_object(
      'ingestion_source', v_ing.ingestion_source,
      'source_url', v_ing.source_url,
      'source_index_url', v_ing.source_index_url,
      'dedup_key', v_ing.dedup_key,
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
      submission_id, title, description, course_id, branch_id, semester_id, subject_id, subject_code,
      exam_session, exam_year, exam_type, file_path, file_name, file_size, mime_type, page_count, file_hash,
      contributor_id, contributor_name, approved_by,
      ingestion_source, source_url, source_index_url, dedup_key, synced_at
    ) values (
      v_sub.id, v_title, v_description, v_course, v_branch, v_semester, v_subject, v_subject_code,
      left(v_exam_session, 60), v_exam_year, v_exam_type, p_public_file_path, v_sub.file_name, v_sub.file_size,
      coalesce(v_sub.mime_type, 'application/pdf'), v_sub.page_count, v_sub.file_hash,
      v_sub.user_id, v_contributor_name, v_admin,
      v_ing.ingestion_source, v_ing.source_url, v_ing.source_index_url, v_ing.dedup_key,
      case when v_ing.id is not null then now() else null end
    ) returning id into v_resource_id;

  elsif v_type = 'important_questions' then
    v_kind := 'important_question';
    insert into public.important_questions (
      submission_id, title, description, course_id, branch_id, semester_id, subject_id, subject_code,
      academic_year, content, file_path, file_name, file_size, mime_type, page_count, file_hash,
      contributor_id, contributor_name, approved_by,
      ingestion_source, source_url, source_index_url, dedup_key, synced_at
    ) values (
      v_sub.id, v_title, v_description, v_course, v_branch, v_semester, v_subject, v_subject_code,
      v_academic_year, v_sub.text_content, p_public_file_path, v_sub.file_name, v_sub.file_size,
      v_sub.mime_type, v_sub.page_count, v_sub.file_hash,
      v_sub.user_id, v_contributor_name, v_admin,
      v_ing.ingestion_source, v_ing.source_url, v_ing.source_index_url, v_ing.dedup_key,
      case when v_ing.id is not null then now() else null end
    ) returning id into v_resource_id;

  else
    v_kind := 'material';
    insert into public.study_materials (
      submission_id, title, description, material_type, course_id, branch_id, semester_id, subject_id, subject_code,
      academic_year, file_path, file_name, file_size, mime_type, page_count, file_hash,
      contributor_id, contributor_name, approved_by,
      ingestion_source, source_url, source_index_url, dedup_key, synced_at
    ) values (
      v_sub.id, v_title, v_description, v_type, v_course, v_branch, v_semester, v_subject, v_subject_code,
      v_academic_year, p_public_file_path, v_sub.file_name, v_sub.file_size,
      coalesce(v_sub.mime_type, 'application/pdf'), v_sub.page_count, v_sub.file_hash,
      v_sub.user_id, v_contributor_name, v_admin,
      v_ing.ingestion_source, v_ing.source_url, v_ing.source_index_url, v_ing.dedup_key,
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
  v_ing public.resource_ingestion_items%rowtype;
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

  if p_action = 'reject' then
    select * into v_ing from public.resource_ingestion_items where submission_id = p_submission_id limit 1;
    if v_ing.id is not null then
      insert into public.resource_ingestion_exclusions (
        ingestion_source, source_url, file_hash, dedup_key, kind, title, reason, excluded_by
      ) values (
        v_ing.ingestion_source, v_ing.source_url, v_ing.file_hash, v_ing.dedup_key, v_ing.resource_kind,
        left(coalesce(v_ing.title, v_sub.title), 160), coalesce(p_note, 'Rejected by administrator'), auth.uid()
      ) on conflict do nothing;
      update public.resource_ingestion_items
         set status = 'excluded', reason = coalesce(p_note, 'Rejected by administrator'), updated_at = now()
       where id = v_ing.id;
    end if;
  end if;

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

-- --------------------------------------------------------------------- grants ----
revoke all on function
  public.ingestion_url_allowed(text),
  public.ingestion_norm_text(text),
  public.tg_submission_before_insert(),
  public.resource_ingestion_status(text),
  public.resource_ingestion_plan(jsonb, integer, boolean, boolean, text),
  public.resource_ingestion_commit(jsonb, jsonb, text),
  public.admin_allow_resource_ingestion(uuid, uuid)
from public, anon, authenticated;

-- Admin moderation RPCs keep their original authenticated grants.
grant execute on function
  public.admin_moderate_content(text, uuid, text, text),
  public.admin_approve_submission(uuid, jsonb, text),
  public.admin_review_submission(uuid, text, text),
  public.admin_allow_resource_ingestion(uuid, uuid)
to authenticated;

-- Status / plan / commit verify admin OR hashed sync secret internally, so the
-- route can call them with the publishable key alone when running a cron dry-run.
grant execute on function
  public.resource_ingestion_status(text),
  public.resource_ingestion_plan(jsonb, integer, boolean, boolean, text),
  public.resource_ingestion_commit(jsonb, jsonb, text)
to anon, authenticated;
