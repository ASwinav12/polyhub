-- Cross-session advisory-lock contention canary for external staging.

create table if not exists staging_validation.lock_marker (
  id integer primary key,
  started_at timestamptz not null default now()
);
revoke all on staging_validation.lock_marker from public, anon, authenticated;

create or replace function staging_validation.hold_ingestion_lock() returns void
language plpgsql
set search_path = ''
as $fn$
begin
  if pg_try_advisory_xact_lock(hashtext('polyhub:resource_ingestion')) then
    insert into staging_validation.lock_marker(id, started_at) values (1, now())
    on conflict (id) do update set started_at = excluded.started_at;
    perform pg_sleep(45);
    delete from staging_validation.lock_marker where id = 1;
  end if;
end;
$fn$;
revoke all on function staging_validation.hold_ingestion_lock() from public, anon, authenticated;

create or replace function staging_validation.lock_contention_run() returns void
language plpgsql
set search_path = ''
as $fn$
declare
  v_mod uuid;
  v_item public.resource_ingestion_items%rowtype;
  v_assessment jsonb;
  v_payload jsonb;
  v_result jsonb;
  v_path text;
begin
  perform set_config('statement_timeout', '0', true);
  if not exists (select 1 from staging_validation.lock_marker where id = 1) then
    raise exception 'ingestion lock marker is not active';
  end if;
  select user_id into v_mod from staging_validation.fixtures where fixture_key = 'moderator';
  select * into v_item from public.resource_ingestion_items
   where source_label = 'External staging gate canary'
   order by created_at desc limit 1;
  if not found then
    raise exception 'gate canary item not found';
  end if;
  select name into v_path from storage.objects
   where bucket_id = 'materials' and name like '2021/2021/%'
   order by created_at desc limit 1;

  select jsonb_build_object(
    'deterministicGate', true,
    'status', 'verified',
    'checks', (
      select jsonb_object_agg(k, jsonb_build_object('status','pass','reason','external staging lock canary'))
      from unnest(array[
        'source_authenticity','source_trust','document_integrity','subject_identification',
        'subject_code','department_mapping','semester_mapping','revision','duplicate_detection',
        'provenance_licensing','educational_relevance','completeness','outdated_or_irrelevant',
        'safety_checks','ocr_confidence'
      ]) k
    )
  ) into v_assessment;

  v_payload := jsonb_build_array(jsonb_build_object(
    'candidate', jsonb_build_object('source','polypmna_notes','sourceUrl',v_item.source_url,'revision','2021','fileName',v_item.file_name),
    'resource', jsonb_build_object(
      'kind','material','title','External staging lock contention canary',
      'courseId','295c9483-bb29-427f-a978-8867707249a4','branchId','7725c1f6-bf50-4d75-a8f7-4854a25efa13',
      'semesterId','06788183-7baf-403a-bb65-c97d09e393c1','subjectId','e9aef507-56f1-4664-a0c1-2ef762dc0be7',
      'revision','2021','materialType','study_notes','academicYear','2021-22',
      'dedupKey','staging|e9aef507-56f1-4664-a0c1-2ef762dc0be7|'||v_item.id::text
    ),
    'outcome','ready','fileHash',v_item.file_hash,'fileSize',1024,
    'storageBucket','materials','storagePath',v_path,'assessment',v_assessment
  ));

  perform set_config('request.jwt.claim.sub', v_mod::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  execute 'set local role authenticated';
  v_result := public.resource_ingestion_commit(v_payload, '{"trigger_source":"admin"}'::jsonb, null);
  execute 'reset role';

  perform staging_validation.record('concurrency.ingestion_lock_contention',
    v_result->>'status'='locked' and v_result->>'reason'='ingestion_in_progress',
    jsonb_build_object('status',v_result->>'status','reason',v_result->>'reason'));
end;
$fn$;
revoke all on function staging_validation.lock_contention_run() from public, anon, authenticated;
