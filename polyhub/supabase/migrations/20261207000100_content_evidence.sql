-- ============================================================================
-- PolyHub 0020: structured content origin, provenance and verification evidence
--
-- UNAPPLIED implementation migration. Prepare/review only; do not run against
-- production without explicit approval. Existing rows are not backfilled or
-- modified. Legacy UI derives origin from ingestion_source until a resource is
-- reviewed and its explicit provenance is recorded.
-- ============================================================================

create type public.content_origin as enum ('official', 'third_party', 'student', 'ai_generated');
create type public.source_trust_level as enum ('high', 'medium', 'review');
create type public.verification_status as enum ('pending', 'verified', 'needs_review', 'quarantined', 'rejected');
create type public.ocr_status as enum ('not_required', 'completed', 'partial', 'failed', 'manual_review');

do $$
declare
  t text;
begin
  foreach t in array array['study_materials', 'previous_year_papers', 'important_questions'] loop
    execute format('alter table public.%I add column if not exists content_origin public.content_origin', t);
    execute format('alter table public.%I add column if not exists source_name text', t);
    execute format('alter table public.%I add column if not exists source_trust public.source_trust_level', t);
    execute format('alter table public.%I add column if not exists discovered_at timestamptz', t);
    execute format('alter table public.%I add column if not exists downloaded_at timestamptz', t);
    execute format('alter table public.%I add column if not exists licensing_info jsonb not null default ''{}''::jsonb', t);
    execute format('alter table public.%I add column if not exists verification_status public.verification_status', t);
    execute format('alter table public.%I add column if not exists verification_evidence jsonb', t);
    if not exists (
      select 1 from pg_constraint c join pg_class r on r.oid = c.conrelid
      where r.relnamespace = 'public'::regnamespace and r.relname = t and c.conname = t || '_source_name_len'
    ) then
      execute format('alter table public.%I add constraint %I check (source_name is null or char_length(source_name) between 2 and 240)', t, t || '_source_name_len');
    end if;
    if not exists (
      select 1 from pg_constraint c join pg_class r on r.oid = c.conrelid
      where r.relnamespace = 'public'::regnamespace and r.relname = t and c.conname = t || '_evidence_gate'
    ) then
      execute format('alter table public.%I add constraint %I check (verification_evidence is null or (verification_evidence ->> ''deterministicGate'')::boolean = true)', t, t || '_evidence_gate');
    end if;
  end loop;
end;
$$;

alter table public.important_questions
  add column if not exists generation_status text
    check (generation_status is null or generation_status in ('not_applicable', 'draft', 'generated', 'reviewed'));

-- Future writes get explicit origin/source metadata. Existing published rows are
-- intentionally untouched; null means legacy provenance that still needs review.
create or replace function public.tg_content_origin_before_write()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.ingestion_source is not null then
    if new.content_origin is null or (tg_op = 'UPDATE' and old.ingestion_source is null and new.content_origin = 'student') then
      new.content_origin := case when new.ingestion_source = 'sitttr_official' then 'official'::public.content_origin else 'third_party'::public.content_origin end;
    end if;
    if new.source_name is null then
      new.source_name := case new.ingestion_source
        when 'sitttr_official' then 'SITTTR Kalamassery (DTE / SBTE Kerala)'
        when 'nss_pandalam' then 'NSS Polytechnic, Pandalam'
        when 'wptc_kayamkulam' then 'WPTC Kayamkulam'
        else 'POLY PMNA Study Hub'
      end;
    end if;
    if new.source_trust is null then
      new.source_trust := case
        when new.ingestion_source = 'sitttr_official' then 'high'::public.source_trust_level
        when new.ingestion_source in ('nss_pandalam', 'wptc_kayamkulam') then 'medium'::public.source_trust_level
        else 'review'::public.source_trust_level
      end;
    end if;
    if new.discovered_at is null then new.discovered_at := coalesce(new.synced_at, now()); end if;
    if new.downloaded_at is null then new.downloaded_at := now(); end if;
  elsif new.content_origin is null then
    new.content_origin := 'student'::public.content_origin;
  end if;
  return new;
end;
$$;

revoke all on function public.tg_content_origin_before_write() from public, anon, authenticated;

drop trigger if exists study_materials_content_origin on public.study_materials;
create trigger study_materials_content_origin before insert or update of ingestion_source, content_origin
  on public.study_materials for each row execute function public.tg_content_origin_before_write();
drop trigger if exists papers_content_origin on public.previous_year_papers;
create trigger papers_content_origin before insert or update of ingestion_source, content_origin
  on public.previous_year_papers for each row execute function public.tg_content_origin_before_write();
drop trigger if exists iq_content_origin on public.important_questions;
create trigger iq_content_origin before insert or update of ingestion_source, content_origin
  on public.important_questions for each row execute function public.tg_content_origin_before_write();

-- Append-only structured evidence. Client roles cannot write this table; the
-- ingestion/review SECURITY DEFINER functions are the only writers.
create table if not exists public.resource_assessments (
  id uuid primary key default gen_random_uuid(),
  resource_kind text not null check (resource_kind in ('material', 'paper', 'important_question', 'video')),
  resource_id uuid,
  ingestion_item_id uuid references public.resource_ingestion_items(id) on delete set null,
  submission_id uuid references public.student_submissions(id) on delete set null,
  status public.verification_status not null,
  assessment jsonb not null check (
    jsonb_typeof(assessment) = 'object'
    and (assessment ->> 'deterministicGate')::boolean = true
    and jsonb_typeof(assessment -> 'checks') = 'object'
  ),
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  constraint resource_assessments_target check (num_nonnulls(resource_id, ingestion_item_id, submission_id) >= 1)
);

create index if not exists resource_assessments_resource_idx on public.resource_assessments(resource_kind, resource_id, created_at desc);
create index if not exists resource_assessments_item_idx on public.resource_assessments(ingestion_item_id, created_at desc);

-- OCR output is admin-only. Original PDFs remain untouched in their existing
-- Storage objects; this table stores derived text/evidence only.
create table if not exists public.document_analyses (
  id uuid primary key default gen_random_uuid(),
  ingestion_item_id uuid not null unique references public.resource_ingestion_items(id) on delete cascade,
  file_hash text check (file_hash is null or file_hash ~ '^[a-f0-9]{64}$'),
  original_source_url text not null,
  provider text not null,
  provider_version text not null,
  status public.ocr_status not null,
  languages text[] not null default '{}',
  page_count integer not null check (page_count >= 0),
  processed_pages integer not null default 0 check (processed_pages >= 0),
  extracted_text text not null default '',
  confidence numeric(5,4) check (confidence is null or confidence between 0 and 1),
  errors jsonb not null default '[]'::jsonb,
  result jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists document_analyses_status_idx on public.document_analyses(status, created_at desc);

alter table public.resource_assessments enable row level security;
alter table public.resource_ingestion_items
  add column if not exists review_storage_bucket text check (review_storage_bucket in ('materials', 'submissions')),
  add column if not exists review_storage_path text check (review_storage_path is null or review_storage_path ~ '^[a-zA-Z0-9_./-]{1,300}$');

alter table public.document_analyses enable row level security;
revoke all on public.resource_assessments from public, anon, authenticated;
revoke all on public.document_analyses from public, anon, authenticated;
grant select on public.resource_assessments to authenticated;
grant select on public.document_analyses to authenticated;

drop policy if exists resource_assessments_admin_read on public.resource_assessments;
create policy resource_assessments_admin_read on public.resource_assessments
  for select to authenticated using ((select public.is_admin()));
drop policy if exists document_analyses_admin_read on public.document_analyses;
create policy document_analyses_admin_read on public.document_analyses
  for select to authenticated using ((select public.is_admin()));

-- Online-resource exception queue. This is inspection/investigation only;
-- it never creates a student submission and never publishes a resource.
create or replace function public.resource_ingestion_review_queue(p_limit integer default 20)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_admin() then raise exception 'admin_session_required'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', i.id, 'status', i.status, 'title', i.title, 'sourceUrl', i.source_url, 'sourceLabel', i.source_label,
      'reason', i.reason, 'subjectCode', i.subject_code, 'fileHash', i.file_hash,
      'storageBucket', i.review_storage_bucket, 'storagePath', i.review_storage_path,
      'ocrStatus', a.status, 'provider', a.provider, 'confidence', a.confidence,
      'pageCount', a.page_count, 'processedPages', a.processed_pages, 'errors', a.errors,
      'textPreview', left(a.extracted_text, 4000), 'hasVerifiedMapping', jsonb_typeof(a.result -> 'verifiedResource') = 'object',
      'hasOriginal', i.review_storage_path is not null
    ) order by i.updated_at desc)
    from public.resource_ingestion_items i
    left join public.document_analyses a on a.ingestion_item_id = i.id
    where i.status in ('quarantined', 'duplicate')
    limit greatest(1, least(50, coalesce(p_limit, 20)))
  ), '[]'::jsonb);
end;
$$;

revoke all on function public.resource_ingestion_review_queue(integer) from public, anon, authenticated;
grant execute on function public.resource_ingestion_review_queue(integer) to authenticated;

insert into public.app_settings (key, value, description) values
  ('analysis.ai_enabled', 'false'::jsonb, 'Optional external AI analysis; remains disabled until separately approved'),
  ('analysis.provider', '"deterministic"'::jsonb, 'Default local analysis provider; no external AI calls'),
  ('ocr.enabled', 'false'::jsonb, 'Local OCR is opt-in; uncertain scans remain in the online-resource exception queue')
on conflict (key) do nothing;
