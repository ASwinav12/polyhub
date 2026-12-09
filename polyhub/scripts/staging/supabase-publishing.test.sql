-- Controlled publishing canaries for the isolated Supabase staging project.
-- No network source fetch, external AI call, or video download is performed.

create or replace function staging_validation.publishing_run() returns void
language plpgsql
set search_path = ''
as $fn$
declare
  v_mod uuid;
  v_super uuid;
  v_student_a uuid;
  v_student_b uuid;
  v_course constant uuid := '295c9483-bb29-427f-a978-8867707249a4';
  v_branch constant uuid := '7725c1f6-bf50-4d75-a8f7-4854a25efa13';
  v_semester constant uuid := '06788183-7baf-403a-bb65-c97d09e393c1';
  v_subject constant uuid := 'e9aef507-56f1-4664-a0c1-2ef762dc0be7';
  v_checks constant text[] := array[
    'source_authenticity','source_trust','document_integrity','subject_identification',
    'subject_code','department_mapping','semester_mapping','revision','duplicate_detection',
    'provenance_licensing','educational_relevance','completeness','outdated_or_irrelevant',
    'safety_checks','ocr_confidence'
  ];
  v_assessment jsonb;
  v_item public.resource_ingestion_items%rowtype;
  v_gate_item public.resource_ingestion_items%rowtype;
  v_payload jsonb;
  v_result jsonb;
  v_resource_id uuid;
  v_check text;
  v_rejected boolean;
  v_video_id text;
  v_video_payload jsonb;
  v_notification jsonb;
  v_external_id text;
  v_submission_id uuid;
  v_public_path text;
  v_stats jsonb;
  v_count integer;
begin
  perform set_config('statement_timeout', '0', true);
  select user_id into v_mod from staging_validation.fixtures where fixture_key = 'moderator';
  select user_id into v_super from staging_validation.fixtures where fixture_key = 'super_admin';
  select user_id into v_student_a from staging_validation.fixtures where fixture_key = 'student_a';
  select user_id into v_student_b from staging_validation.fixtures where fixture_key = 'student_b';

  select jsonb_build_object(
    'deterministicGate', true,
    'status', 'verified',
    'checks', (
      select jsonb_object_agg(k, jsonb_build_object('status','pass','reason','external staging canary'))
      from unnest(v_checks) k
    )
  ) into v_assessment;

  -- Verified online material canary.
  insert into storage.objects(bucket_id, name, metadata)
  values ('materials', '2021/2021/' || gen_random_uuid()::text || '.pdf', '{"size":1024}'::jsonb)
  returning name into v_public_path;

  insert into public.resource_ingestion_items(
    ingestion_source, source_url, source_label, file_name, revision, status, file_hash
  ) values (
    'polypmna_notes',
    'https://raw.githubusercontent.com/nandurpm/poly-pmna-pdf-files/' || repeat('a',40) || '/notes/2021/STAGING/v1/' || gen_random_uuid()::text || '.pdf',
    'External staging canary',
    'external-canary.pdf', '2021', 'discovered', encode(extensions.digest(gen_random_uuid()::text,'sha256'),'hex')
  ) returning * into v_item;

  v_payload := jsonb_build_array(jsonb_build_object(
    'candidate', jsonb_build_object(
      'source','polypmna_notes','sourceUrl',v_item.source_url,
      'indexUrl','https://raw.githubusercontent.com/nandurpm/poly-pmna-pdf-files/manifests/notes-2021.json',
      'revision','2021','fileName',v_item.file_name,'sourceLabel','External staging canary'
    ),
    'resource', jsonb_build_object(
      'kind','material','title','External staging verified material','description','Controlled canary; no network fetch.',
      'courseId',v_course,'branchId',v_branch,'semesterId',v_semester,'subjectId',v_subject,
      'revision','2021','materialType','study_notes','academicYear','2021-22','examSession','2021',
      'examYear',2021,'examType','regular','pageCount',1,'dedupKey','staging|'||v_subject::text||'|'||v_item.id::text
    ),
    'outcome','ready','fileHash',v_item.file_hash,'fileSize',1024,
    'storageBucket','materials','storagePath',v_public_path,'assessment',v_assessment
  ));

  perform set_config('request.jwt.claim.sub', v_mod::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  execute 'set local role authenticated';
  v_result := public.resource_ingestion_commit(v_payload, '{"trigger_source":"admin"}'::jsonb, null);
  execute 'reset role';

  v_resource_id := nullif(v_result #>> '{results,0,resource_id}', '')::uuid;
  perform staging_validation.record('publishing.online_material_auto_published',
    v_result ->> 'inserted' = '1' and v_resource_id is not null and exists (
      select 1 from public.study_materials where id = v_resource_id and is_published and submission_id is null
    ) and exists (
      select 1 from public.resource_ingestion_items where id = v_item.id and status = 'published'
    ),
    jsonb_build_object('resource_id',v_resource_id,'queue_status','published'));

  -- Duplicate replay must not create a second publication.
  perform set_config('request.jwt.claim.sub', v_mod::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  execute 'set local role authenticated';
  v_result := public.resource_ingestion_commit(v_payload, '{"trigger_source":"admin"}'::jsonb, null);
  execute 'reset role';
  perform staging_validation.record('publishing.duplicate_replay_blocked',
    v_result ->> 'inserted' = '0' and (v_result ->> 'duplicate')::integer >= 1,
    jsonb_build_object('duplicate',v_result->>'duplicate','inserted',v_result->>'inserted'));

  -- Every one of the 15 mandatory checks is individually required.
  insert into public.resource_ingestion_items(
    ingestion_source, source_url, source_label, file_name, revision, status, file_hash
  ) values (
    'polypmna_notes',
    'https://raw.githubusercontent.com/nandurpm/poly-pmna-pdf-files/' || repeat('b',40) || '/notes/2021/STAGING/v1/' || gen_random_uuid()::text || '.pdf',
    'External staging gate canary','external-gate.pdf','2021','discovered',
    encode(extensions.digest(gen_random_uuid()::text,'sha256'),'hex')
  ) returning * into v_gate_item;

  for v_check in select unnest(v_checks) loop
    v_payload := jsonb_build_array(jsonb_build_object(
      'candidate', jsonb_build_object('source','polypmna_notes','sourceUrl',v_gate_item.source_url,'revision','2021','fileName',v_gate_item.file_name),
      'resource', jsonb_build_object('kind','material','title','External staging gate canary','courseId',v_course,'branchId',v_branch,'semesterId',v_semester,'subjectId',v_subject,'revision','2021','materialType','study_notes','academicYear','2021-22','dedupKey','staging|'||v_subject::text||'|'||v_gate_item.id::text),
      'outcome','ready','fileHash',v_gate_item.file_hash,'fileSize',1024,'storageBucket','materials','storagePath',v_public_path,
      'assessment', v_assessment #- array['checks',v_check]
    ));
    v_rejected := false;
    begin
      perform set_config('request.jwt.claim.sub', v_mod::text, true);
      perform set_config('request.jwt.claim.role', 'authenticated', true);
      execute 'set local role authenticated';
      perform public.resource_ingestion_commit(v_payload, '{}'::jsonb, null);
    exception when others then
      v_rejected := sqlerrm like '%mandatory_checks_failed%';
    end;
    execute 'reset role';
    if not v_rejected then
      raise exception 'mandatory evidence check was not rejected: %', v_check;
    end if;
  end loop;
  perform staging_validation.record('publishing.all_15_evidence_checks_required', true,
    jsonb_build_object('checks_removed_individually',15));

  -- Metadata-only online video canary and duplicate protection.
  v_video_id := substr(replace(gen_random_uuid()::text,'-',''),1,11);
  v_video_payload := jsonb_build_object(
    'videoId',v_video_id,'sourceUrl','https://www.youtube.com/watch?v='||v_video_id,
    'title','External staging verified online video','description','Metadata-only canary; no video download.',
    'courseId',v_course,'branchId',v_branch,'semesterId',v_semester,'subjectId',v_subject,
    'revision','2021','contentOrigin','third_party','channelId','UCstaging'||substr(replace(gen_random_uuid()::text,'-',''),1,20),
    'channelName','External Staging Channel','isOfficial',false,'language','en','chapter','Staging'
  );
  perform set_config('request.jwt.claim.sub', v_mod::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  execute 'set local role authenticated';
  v_resource_id := public.resource_ingestion_publish_online_video(v_video_payload, v_assessment);
  execute 'reset role';
  perform staging_validation.record('publishing.online_video_auto_published',
    exists (select 1 from public.educational_videos where id=v_resource_id and status='approved' and verification_status='verified')
    and exists (select 1 from public.resource_assessments where resource_kind='video' and resource_id=v_resource_id and status='verified'),
    jsonb_build_object('video_id',v_resource_id,'youtube_id',v_video_id,'downloaded',false));

  v_rejected := false;
  begin
    perform set_config('request.jwt.claim.sub', v_mod::text, true);
    perform set_config('request.jwt.claim.role', 'authenticated', true);
    execute 'set local role authenticated';
    perform public.resource_ingestion_publish_online_video(v_video_payload, v_assessment);
  exception when others then
    v_rejected := sqlerrm like '%duplicate_resource%';
  end;
  execute 'reset role';
  perform staging_validation.record('publishing.online_video_duplicate_blocked', v_rejected,
    jsonb_build_object('youtube_id',v_video_id));

  -- Official SBTE notification uses its separate verified-source workflow.
  v_external_id := 'sbte:staging-' || gen_random_uuid()::text;
  v_notification := jsonb_build_array(jsonb_build_object(
    'externalId',v_external_id,'sourceUrl','https://sbte.kerala.gov.in/staging-notification',
    'title','Official SBTE staging notification','fullTitle','Official SBTE staging notification',
    'body','Controlled canary; no network request was made.','category','exam_notification',
    'publishedOn','2026-12-07','referenceNo','STG-2026-01','upstreamType','notification'
  ));
  perform set_config('request.jwt.claim.sub', v_mod::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  execute 'set local role authenticated';
  v_result := public.ingest_sbte_notifications(v_notification, '{"trigger_source":"admin"}'::jsonb, null);
  execute 'reset role';
  perform staging_validation.record('publishing.official_notification_auto_published',
    v_result->>'mode'='auto_publish' and v_result->>'inserted'='1' and exists (
      select 1 from public.university_notifications where external_id=v_external_id and status='approved' and is_official and verified_by is null and verified_at is not null
    ),
    jsonb_build_object('external_id',v_external_id,'mode',v_result->>'mode'));

  perform set_config('request.jwt.claim.sub', v_mod::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  execute 'set local role authenticated';
  v_result := public.ingest_sbte_notifications(v_notification, '{"trigger_source":"admin"}'::jsonb, null);
  execute 'reset role';
  perform staging_validation.record('publishing.official_notification_duplicate_blocked',
    v_result->>'inserted'='0' and v_result->>'unchanged'='1',
    jsonb_build_object('unchanged',v_result->>'unchanged'));

  -- Student uploads remain pending until a different administrator approves.
  v_submission_id := gen_random_uuid();
  perform set_config('request.jwt.claim.sub', v_student_a::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  execute 'set local role authenticated';
  insert into public.student_submissions(
    id,user_id,title,material_type,course_id,branch_id,semester_id,subject_id,
    file_path,file_name,file_size,mime_type,file_hash
  ) values (
    v_submission_id,v_student_a,'External staging student approval','study_notes',v_course,v_branch,v_semester,v_subject,
    v_student_a::text||'/'||v_submission_id::text||'.pdf','student-approval.pdf',1024,'application/pdf',
    encode(extensions.digest(gen_random_uuid()::text,'sha256'),'hex')
  );
  execute 'reset role';
  v_public_path := '2021/2021/' || gen_random_uuid()::text || '.pdf';
  insert into storage.objects(bucket_id,name,metadata) values ('materials',v_public_path,'{"size":1024}'::jsonb);

  v_rejected := false;
  begin
    perform set_config('request.jwt.claim.sub', v_student_a::text, true);
    perform set_config('request.jwt.claim.role', 'authenticated', true);
    execute 'set local role authenticated';
    perform public.admin_approve_submission(v_submission_id, '{}'::jsonb, v_public_path);
  exception when others then
    v_rejected := sqlerrm like '%forbidden%' or sqlerrm like '%permission denied%';
  end;
  execute 'reset role';
  perform staging_validation.record('publishing.student_cannot_self_publish', v_rejected,
    jsonb_build_object('submission_id',v_submission_id));

  perform set_config('request.jwt.claim.sub', v_mod::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  execute 'set local role authenticated';
  v_result := public.admin_approve_submission(v_submission_id, '{}'::jsonb, v_public_path);
  execute 'reset role';
  perform staging_validation.record('publishing.student_admin_approval_publishes',
    v_result->>'kind'='material' and exists (
      select 1 from public.student_submissions where id=v_submission_id and status='approved' and reviewed_by=v_mod
    ),
    jsonb_build_object('submission_id',v_submission_id,'resource_id',v_result->>'id'));

  -- Administrator self-approval is rejected; another administrator may approve.
  v_submission_id := gen_random_uuid();
  perform set_config('request.jwt.claim.sub', v_super::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  execute 'set local role authenticated';
  insert into public.student_submissions(
    id,user_id,title,material_type,course_id,branch_id,semester_id,subject_id,
    file_path,file_name,file_size,mime_type,file_hash
  ) values (
    v_submission_id,v_super,'External staging admin self approval','study_notes',v_course,v_branch,v_semester,v_subject,
    v_super::text||'/'||v_submission_id::text||'.pdf','admin-self-approval.pdf',1024,'application/pdf',
    encode(extensions.digest(gen_random_uuid()::text,'sha256'),'hex')
  );
  execute 'reset role';
  v_public_path := '2021/2021/' || gen_random_uuid()::text || '.pdf';
  insert into storage.objects(bucket_id,name,metadata) values ('materials',v_public_path,'{"size":1024}'::jsonb);
  v_rejected := false;
  begin
    perform set_config('request.jwt.claim.sub', v_super::text, true);
    perform set_config('request.jwt.claim.role', 'authenticated', true);
    execute 'set local role authenticated';
    perform public.admin_approve_submission(v_submission_id, '{}'::jsonb, v_public_path);
  exception when others then
    v_rejected := sqlerrm like '%self_approval_forbidden%';
  end;
  execute 'reset role';
  perform staging_validation.record('publishing.admin_self_approval_blocked', v_rejected,
    jsonb_build_object('submission_id',v_submission_id));

  perform set_config('request.jwt.claim.sub', v_mod::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  execute 'set local role authenticated';
  v_result := public.admin_approve_submission(v_submission_id, '{}'::jsonb, v_public_path);
  execute 'reset role';
  perform staging_validation.record('publishing.different_admin_approval_allowed',
    v_result->>'kind'='material' and exists (
      select 1 from public.student_submissions where id=v_submission_id and status='approved' and reviewed_by=v_mod
    ),
    jsonb_build_object('submission_id',v_submission_id));

  -- Rejection creates no public resource.
  v_submission_id := gen_random_uuid();
  perform set_config('request.jwt.claim.sub', v_student_b::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  execute 'set local role authenticated';
  insert into public.student_submissions(
    id,user_id,title,material_type,course_id,branch_id,semester_id,subject_id,
    file_path,file_name,file_size,mime_type,file_hash
  ) values (
    v_submission_id,v_student_b,'External staging student rejection','study_notes',v_course,v_branch,v_semester,v_subject,
    v_student_b::text||'/'||v_submission_id::text||'.pdf','student-rejection.pdf',1024,'application/pdf',
    encode(extensions.digest(gen_random_uuid()::text,'sha256'),'hex')
  );
  execute 'reset role';
  perform set_config('request.jwt.claim.sub', v_mod::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  execute 'set local role authenticated';
  perform public.admin_review_submission(v_submission_id, 'reject', 'External staging rejection');
  execute 'reset role';
  perform staging_validation.record('publishing.student_rejection_not_published',
    exists (select 1 from public.student_submissions where id=v_submission_id and status='rejected')
    and not exists (select 1 from public.study_materials where submission_id=v_submission_id),
    jsonb_build_object('submission_id',v_submission_id));

  -- Dashboard statistics and role boundary.
  perform set_config('request.jwt.claim.sub', v_mod::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  execute 'set local role authenticated';
  v_stats := public.admin_publishing_stats();
  execute 'reset role';
  perform staging_validation.record('publishing.dashboard_stats_available',
    (v_stats->>'online_auto_published')::integer >= 2
    and (v_stats->>'student_approved')::integer >= 2
    and (v_stats->>'official_notifications_published')::integer >= 1,
    jsonb_build_object('stats',v_stats));

  v_rejected := false;
  begin
    perform set_config('request.jwt.claim.sub', v_student_a::text, true);
    perform set_config('request.jwt.claim.role', 'authenticated', true);
    execute 'set local role authenticated';
    perform public.admin_publishing_stats();
  exception when others then
    v_rejected := sqlerrm like '%admin_session_required%';
  end;
  execute 'reset role';
  perform staging_validation.record('publishing.student_dashboard_denied', v_rejected, '{}'::jsonb);
end;
$fn$;
revoke all on function staging_validation.publishing_run() from public, anon, authenticated;
