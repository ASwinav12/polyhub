-- ============================================================================
-- PolyHub 0021: atomic ingestion claims, leases, checkpoints and retry recovery
--
-- UNAPPLIED implementation migration. Existing queue rows are preserved. Live
-- publishing still requires an administrator session; this migration does not
-- introduce a service-role key or weaken Storage RLS.
-- ============================================================================

-- Preserve the previous implementation under an internal name, then replace
-- its public entry point with the online-publishing policy gate. The legacy
-- function still performs catalog/file/idempotency checks, but can no longer be
-- called directly by client roles.
alter function public.resource_ingestion_commit(jsonb, jsonb, text)
  rename to resource_ingestion_commit_legacy;
revoke all on function public.resource_ingestion_commit_legacy(jsonb, jsonb, text) from public, anon, authenticated;

insert into public.app_settings (key, value, description) values
  ('ingestion.mode', '"auto_publish"'::jsonb, 'Online resources publish automatically after every mandatory verification and safety check; student uploads use separate admin moderation')
on conflict (key) do update
  set value = excluded.value, description = excluded.description;

create or replace function public.resource_ingestion_commit(
  p_items jsonb,
  p_run jsonb,
  p_sync_secret text default null
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_item jsonb;
  v_assessment jsonb;
  v_checks jsonb;
  v_check jsonb;
  v_status text;
begin
  if not public.is_admin() then
    if not public.notification_sync_secret_matches(p_sync_secret) then
      raise exception 'forbidden';
    end if;
    if jsonb_array_length(coalesce(p_items, '[]'::jsonb)) > 0 then
      raise exception 'admin_session_required';
    end if;
  end if;

  if p_items is not null and jsonb_typeof(p_items) <> 'array' then
    raise exception 'invalid_payload';
  end if;

  for v_item in select value from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) loop
    if v_item ->> 'outcome' <> 'ready' then
      continue;
    end if;

    v_assessment := v_item -> 'assessment';
    v_checks := v_assessment -> 'checks';
    if jsonb_typeof(v_assessment) <> 'object'
       or jsonb_typeof(v_checks) <> 'object'
       or coalesce((v_assessment ->> 'deterministicGate')::boolean, false) is not true
       or v_assessment ->> 'status' is distinct from 'verified' then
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

    if v_item ->> 'storageBucket' is distinct from 'materials' then
      raise exception 'online_resources_require_public_storage';
    end if;
    if jsonb_typeof(v_item -> 'resource') is distinct from 'object' then
      raise exception 'verified_resource_required';
    end if;
  end loop;

  return public.resource_ingestion_commit_legacy(p_items, p_run, p_sync_secret);
end;
$$;

revoke all on function public.resource_ingestion_commit(jsonb, jsonb, text) from public, anon, authenticated;
grant execute on function public.resource_ingestion_commit(jsonb, jsonb, text) to anon, authenticated;

alter table public.resource_ingestion_items drop constraint if exists resource_ingestion_items_status_check;
alter table public.resource_ingestion_items
  add constraint resource_ingestion_items_status_check
  check (status in ('discovered', 'processing', 'published', 'queued_review', 'duplicate', 'excluded', 'quarantined', 'failed'));

alter table public.resource_ingestion_items
  add column if not exists claimed_by text,
  add column if not exists claim_token uuid,
  add column if not exists lease_expires_at timestamptz,
  add column if not exists checkpoint jsonb not null default '{}'::jsonb,
  add column if not exists next_attempt_at timestamptz,
  add column if not exists last_error text;

create index if not exists resource_ingestion_items_claim_idx
  on public.resource_ingestion_items (status, lease_expires_at, next_attempt_at, created_at);
create index if not exists resource_ingestion_items_fair_idx
  on public.resource_ingestion_items (attempts, coalesce(last_attempt_at, created_at), created_at);

-- Only administrators may claim live work. Bearer cron callers may enqueue
-- discovery in a future migration, but cannot download/publish through Storage.
create or replace function public.resource_ingestion_claim(
  p_worker_id text,
  p_limit integer default 4,
  p_lease_seconds integer default 120,
  p_source text default null,
  p_revision text default null
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_limit integer := greatest(1, least(8, coalesce(p_limit, 4)));
  v_lease integer := greatest(30, least(600, coalesce(p_lease_seconds, 120)));
  v_claim_token uuid := gen_random_uuid();
  v_rows jsonb;
begin
  if not public.is_admin() then raise exception 'admin_session_required'; end if;
  if p_worker_id is null or char_length(btrim(p_worker_id)) not between 3 and 120 then raise exception 'invalid_worker_id'; end if;
  if p_source is not null and p_source not in ('nss_pandalam', 'wptc_kayamkulam', 'polypmna_notes', 'sitttr_official') then raise exception 'invalid_filter'; end if;
  if p_revision is not null and not exists (select 1 from public.revision_schemes r where r.code = p_revision) then raise exception 'invalid_filter'; end if;

  if not pg_try_advisory_xact_lock(hashtext('polyhub:resource_ingestion')) then
    return jsonb_build_object('status', 'locked', 'reason', 'ingestion_in_progress', 'items', '[]'::jsonb);
  end if;

  with eligible as (
    select i.id
      from public.resource_ingestion_items i
     where (i.status = 'discovered'
            or (i.status = 'failed' and i.attempts < 3 and (i.next_attempt_at is null or i.next_attempt_at <= now()))
            or (i.status = 'processing' and (i.lease_expires_at is null or i.lease_expires_at <= now())))
       and (p_source is null or i.ingestion_source = p_source)
       and (p_revision is null or i.revision = p_revision)
     order by i.attempts asc, coalesce(i.last_attempt_at, i.created_at) asc, i.created_at asc, i.source_url asc
     for update skip locked
     limit v_limit
  ), claimed as (
    update public.resource_ingestion_items i
       set status = 'processing',
           claimed_by = left(btrim(p_worker_id), 120),
           claim_token = v_claim_token,
           lease_expires_at = now() + make_interval(secs => v_lease),
           attempts = i.attempts + 1,
           last_attempt_at = now(),
           last_error = null,
           updated_at = now()
      from eligible e
     where i.id = e.id
    returning i.*
  )
  select coalesce(jsonb_agg(to_jsonb(c) order by c.created_at, c.source_url), '[]'::jsonb) into v_rows from claimed c;

  return jsonb_build_object('status', 'ok', 'claim_token', v_claim_token, 'items', v_rows);
end;
$$;

create or replace function public.resource_ingestion_heartbeat(
  p_item_id uuid,
  p_claim_token uuid,
  p_worker_id text,
  p_lease_seconds integer default 120
)
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_updated integer;
begin
  if not public.is_admin() then raise exception 'admin_session_required'; end if;
  update public.resource_ingestion_items
     set lease_expires_at = now() + make_interval(secs => greatest(30, least(600, coalesce(p_lease_seconds, 120)))),
         updated_at = now()
   where id = p_item_id
     and status = 'processing'
     and claim_token = p_claim_token
     and claimed_by = p_worker_id
     and lease_expires_at > now();
  get diagnostics v_updated = row_count;
  if v_updated = 0 then raise exception 'lease_expired_or_not_owned'; end if;
  return true;
end;
$$;

create or replace function public.resource_ingestion_checkpoint(
  p_item_id uuid,
  p_claim_token uuid,
  p_worker_id text,
  p_stage text,
  p_payload jsonb default '{}'::jsonb
)
returns boolean
language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_admin() then raise exception 'admin_session_required'; end if;
  if p_stage is null or char_length(p_stage) not between 1 and 80 then raise exception 'invalid_stage'; end if;
  perform public.resource_ingestion_heartbeat(p_item_id, p_claim_token, p_worker_id);
  update public.resource_ingestion_items
     set checkpoint = coalesce(checkpoint, '{}'::jsonb) || jsonb_build_object(p_stage, coalesce(p_payload, '{}'::jsonb)),
         updated_at = now()
   where id = p_item_id and claim_token = p_claim_token and status = 'processing';
  return true;
end;
$$;

create or replace function public.resource_ingestion_release(
  p_item_id uuid,
  p_claim_token uuid,
  p_worker_id text,
  p_success boolean,
  p_error text default null,
  p_retry_delay_seconds integer default 30
)
returns boolean
language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_admin() then raise exception 'admin_session_required'; end if;
  update public.resource_ingestion_items
     set status = case when p_success then 'discovered' else 'failed' end,
         claimed_by = null,
         claim_token = null,
         lease_expires_at = null,
         next_attempt_at = case when p_success then null else now() + make_interval(secs => greatest(1, least(3600, coalesce(p_retry_delay_seconds, 30)))) end,
         last_error = left(coalesce(p_error, ''), 1000),
         updated_at = now()
   where id = p_item_id and claim_token = p_claim_token and claimed_by = p_worker_id and status = 'processing';
  if not found then raise exception 'lease_expired_or_not_owned'; end if;
  return true;
end;
$$;

-- Wraps the existing idempotent commit RPC. The advisory lock is held for the
-- whole transaction, every submitted URL must be owned by this worker's valid
-- lease, and claims are cleared only after the existing commit succeeds.
create or replace function public.resource_ingestion_commit_claimed(
  p_items jsonb,
  p_run jsonb,
  p_claim_token uuid,
  p_worker_id text
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_item jsonb;
  v_url text;
  v_item_id uuid;
  v_result jsonb;
  v_assessment jsonb;
  v_analysis jsonb;
  v_resource_id uuid;
begin
  if not public.is_admin() then raise exception 'admin_session_required'; end if;
  if p_claim_token is null or p_worker_id is null then raise exception 'invalid_claim'; end if;
  if not pg_try_advisory_xact_lock(hashtext('polyhub:resource_ingestion')) then
    return jsonb_build_object('status', 'locked', 'reason', 'ingestion_in_progress');
  end if;

  for v_item in select value from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) loop
    v_url := nullif(btrim(v_item -> 'candidate' ->> 'sourceUrl'), '');
    if v_url is null or not exists (
      select 1 from public.resource_ingestion_items i
       where i.source_url = v_url
         and i.status = 'processing'
         and i.claim_token = p_claim_token
         and i.claimed_by = p_worker_id
         and i.lease_expires_at > now()
    ) then
      raise exception 'lease_expired_or_not_owned';
    end if;
  end loop;

  v_result := public.resource_ingestion_commit(p_items, p_run, null);

  -- Append structured evidence and OCR output after the idempotent resource
  -- commit. All writes share its transaction: failure rolls everything back.
  for v_item in select value from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) loop
    v_url := nullif(btrim(v_item -> 'candidate' ->> 'sourceUrl'), '');
    select i.id into v_item_id from public.resource_ingestion_items i where i.source_url = v_url;
    v_assessment := v_item -> 'assessment';
    if v_item_id is not null and jsonb_typeof(v_assessment) = 'object' and coalesce((v_assessment ->> 'deterministicGate')::boolean, false) then
      select nullif(r ->> 'resource_id', '')::uuid into v_resource_id
        from jsonb_array_elements(coalesce(v_result -> 'results', '[]'::jsonb)) r
       where r ->> 'source_url' = v_url
       order by (r ->> 'outcome' in ('published', 'queued_review')) desc
       limit 1;
      insert into public.resource_assessments (resource_kind, resource_id, ingestion_item_id, status, assessment)
      values (
        coalesce(nullif(v_item -> 'resource' ->> 'kind', ''), 'material'),
        v_resource_id,
        v_item_id,
        (v_assessment ->> 'status')::public.verification_status,
        v_assessment
      );
    end if;

    v_analysis := v_item -> 'documentAnalysis';
    if v_item_id is not null and jsonb_typeof(v_analysis) = 'object' then
      insert into public.document_analyses (
        ingestion_item_id, file_hash, original_source_url, provider, provider_version,
        status, languages, page_count, processed_pages, extracted_text, confidence, errors, result
      ) values (
        v_item_id, lower(v_item ->> 'fileHash'), v_url,
        coalesce(v_analysis ->> 'provider', 'unknown'), coalesce(v_analysis ->> 'providerVersion', 'unknown'),
        (v_analysis ->> 'status')::public.ocr_status,
        coalesce((select array_agg(value) from jsonb_array_elements_text(coalesce(v_analysis -> 'languages', '[]'::jsonb))), '{}'::text[]),
        greatest(0, coalesce((v_analysis ->> 'pageCount')::integer, 0)),
        greatest(0, coalesce((v_analysis ->> 'processedPages')::integer, 0)),
        left(coalesce(v_analysis ->> 'text', ''), 100000),
        (v_analysis ->> 'confidence')::numeric,
        coalesce(v_analysis -> 'errors', '[]'::jsonb),
        v_analysis
      )
      on conflict (ingestion_item_id) do update
        set file_hash = excluded.file_hash, provider = excluded.provider,
            provider_version = excluded.provider_version, status = excluded.status,
            languages = excluded.languages, page_count = excluded.page_count,
            processed_pages = excluded.processed_pages, extracted_text = excluded.extracted_text,
            confidence = excluded.confidence, errors = excluded.errors, result = excluded.result,
            created_at = now();

      if coalesce((v_analysis ->> 'originalRetained')::boolean, false) then
        update public.resource_ingestion_items
           set review_storage_bucket = v_item ->> 'storageBucket',
               review_storage_path = v_item ->> 'storagePath'
         where id = v_item_id;
      end if;
    end if;
  end loop;

  -- The legacy commit moves each row to its terminal/queue status (published,
  -- duplicate, quarantined, excluded, or failed). Clear lease columns by the
  -- unique fencing token rather than requiring status = 'processing', otherwise
  -- successfully published rows would retain stale claim metadata.
  update public.resource_ingestion_items
     set claimed_by = null, claim_token = null, lease_expires_at = null, updated_at = now()
   where claim_token = p_claim_token and claimed_by = p_worker_id;
  return v_result;
end;
$$;

revoke all on function public.resource_ingestion_claim(text, integer, integer, text, text) from public, anon, authenticated;
revoke all on function public.resource_ingestion_heartbeat(uuid, uuid, text, integer) from public, anon, authenticated;
revoke all on function public.resource_ingestion_checkpoint(uuid, uuid, text, text, jsonb) from public, anon, authenticated;
revoke all on function public.resource_ingestion_release(uuid, uuid, text, boolean, text, integer) from public, anon, authenticated;
revoke all on function public.resource_ingestion_commit_claimed(jsonb, jsonb, uuid, text) from public, anon, authenticated;
grant execute on function public.resource_ingestion_claim(text, integer, integer, text, text) to authenticated;
grant execute on function public.resource_ingestion_heartbeat(uuid, uuid, text, integer) to authenticated;
grant execute on function public.resource_ingestion_checkpoint(uuid, uuid, text, text, jsonb) to authenticated;
grant execute on function public.resource_ingestion_release(uuid, uuid, text, boolean, text, integer) to authenticated;
grant execute on function public.resource_ingestion_commit_claimed(jsonb, jsonb, uuid, text) to authenticated;
