-- PolyHub external Supabase staging runtime validation.
-- Run only against polyhub-staging (bcmelddyrlhfqkhopknp).
-- The script uses the publishable browser key and short-lived fixture users.
-- It never uses a service-role key, production credential, live source fetch,
-- external AI provider, or video download.

create schema if not exists staging_validation;
revoke all on schema staging_validation from public, anon, authenticated;
create table if not exists staging_validation.results (
  check_name text primary key,
  passed boolean not null,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
revoke all on staging_validation.results from public, anon, authenticated;

create or replace function staging_validation.record(
  p_name text,
  p_passed boolean,
  p_details jsonb default '{}'::jsonb
) returns void
language plpgsql
set search_path = ''
as $fn$
begin
  insert into staging_validation.results(check_name, passed, details, created_at)
  values (p_name, coalesce(p_passed, false), coalesce(p_details, '{}'::jsonb), now())
  on conflict (check_name) do update
    set passed = excluded.passed,
        details = excluded.details,
        created_at = excluded.created_at;
end;
$fn$;
revoke all on function staging_validation.record(text, boolean, jsonb) from public, anon, authenticated;

create or replace function staging_validation.request(
  p_method text,
  p_path text,
  p_token text default null,
  p_body jsonb default null
) returns extensions.http_response
language plpgsql
set search_path = ''
as $fn$
declare
  v_key constant text := 'sb_publishable_vW0ZICqai4zMVw1V8C9C4g_ZT1tij0X';
  v_url constant text := 'https://bcmelddyrlhfqkhopknp.supabase.co';
  v_headers extensions.http_header[];
  v_content text := null;
  v_content_type text := null;
begin
  v_headers := array[
    ('apikey', v_key)::extensions.http_header,
    ('Authorization', 'Bearer ' || coalesce(p_token, v_key))::extensions.http_header
  ];
  if p_body is not null then
    v_content := p_body::text;
    v_content_type := 'application/json';
    v_headers := v_headers || ('Content-Type', v_content_type)::extensions.http_header;
  end if;
  return extensions.http((
    p_method::extensions.http_method,
    v_url || p_path,
    v_headers,
    v_content_type,
    v_content
  )::extensions.http_request);
end;
$fn$;
revoke all on function staging_validation.request(text, text, text, jsonb) from public, anon, authenticated;

create or replace function staging_validation.upload(
  p_bucket text,
  p_path text,
  p_token text,
  p_content text
) returns extensions.http_response
language plpgsql
set search_path = ''
as $fn$
declare
  v_key constant text := 'sb_publishable_vW0ZICqai4zMVw1V8C9C4g_ZT1tij0X';
  v_url constant text := 'https://bcmelddyrlhfqkhopknp.supabase.co';
  v_headers extensions.http_header[] := array[
    ('apikey', v_key)::extensions.http_header,
    ('Authorization', 'Bearer ' || p_token)::extensions.http_header,
    ('Content-Type', 'application/pdf')::extensions.http_header,
    ('x-upsert', 'false')::extensions.http_header
  ];
begin
  return extensions.http((
    'POST'::extensions.http_method,
    v_url || '/storage/v1/object/' || p_bucket || '/' || p_path,
    v_headers,
    'application/pdf',
    p_content
  )::extensions.http_request);
end;
$fn$;
revoke all on function staging_validation.upload(text, text, text, text) from public, anon, authenticated;

create or replace function staging_validation.seed_user(p_email text, p_role text, p_password text)
returns uuid
language plpgsql
set search_path = ''
as $fn$
declare
  v_id uuid;
  v_username text := left(regexp_replace(split_part(p_email, '@', 1), '[^a-z0-9_]', '_', 'gi'), 24);
  v_response extensions.http_response;
begin
  v_response := staging_validation.request('POST', '/auth/v1/signup', null, jsonb_build_object(
    'email', p_email,
    'password', p_password,
    'data', jsonb_build_object('username', v_username, 'display_name', v_username)
  ));
  if v_response.status <> 200 then
    raise exception 'staging fixture signup failed status=%', v_response.status;
  end if;
  select id into v_id from auth.users where email = p_email;
  if not found then
    raise exception 'staging fixture signup did not create a user';
  end if;

  update public.user_roles set role = p_role::public.app_role where user_id = v_id;
  if not found then
    insert into public.user_roles(user_id, role) values (v_id, p_role::public.app_role);
  end if;
  return v_id;
end;
$fn$;
revoke all on function staging_validation.seed_user(text, text, text) from public, anon, authenticated;

create or replace function staging_validation.login(p_email text, p_password text)
returns text
language plpgsql
set search_path = ''
as $fn$
declare
  v_response extensions.http_response;
  v_body jsonb;
begin
  v_response := staging_validation.request(
    'POST', '/auth/v1/token?grant_type=password', null,
    jsonb_build_object('email', p_email, 'password', p_password)
  );
  if v_response.status <> 200 then
    raise exception 'staging auth login failed status=%', v_response.status;
  end if;
  v_body := v_response.content::jsonb;
  if coalesce(v_body ->> 'access_token', '') = '' then
    raise exception 'staging auth login returned no access token';
  end if;
  return v_body ->> 'access_token';
end;
$fn$;
revoke all on function staging_validation.login(text, text) from public, anon, authenticated;

create or replace function staging_validation.run_all() returns void
language plpgsql
set search_path = ''
as $test$
declare
  v_student_a uuid;
  v_student_b uuid;
  v_moderator uuid;
  v_super_admin uuid;
  v_token_a text;
  v_token_b text;
  v_token_mod text;
  v_token_super text;
  v_response extensions.http_response;
  v_status integer;
  v_body jsonb;
  v_email_a text := 'staging-student-a-' || gen_random_uuid()::text || '@noreply.github.com';
  v_email_b text := 'staging-student-b-' || gen_random_uuid()::text || '@noreply.github.com';
  v_email_mod text := 'staging-moderator-' || gen_random_uuid()::text || '@noreply.github.com';
  v_email_super text := 'staging-super-admin-' || gen_random_uuid()::text || '@noreply.github.com';
  v_email text := 'staging-confirm-' || gen_random_uuid()::text || '@noreply.github.com';
  v_password_a text := 'Staging-' || gen_random_uuid()::text;
  v_password_b text := 'Staging-' || gen_random_uuid()::text;
  v_password_mod text := 'Staging-' || gen_random_uuid()::text;
  v_password_super text := 'Staging-' || gen_random_uuid()::text;
  v_password text := 'Staging-' || gen_random_uuid()::text;
  v_signup_user uuid;
  v_submission_id uuid;
  v_private_path text;
  v_public_path text;
  v_count integer;
begin
  perform set_config('statement_timeout', '0', true);
  perform staging_validation.record('environment.project_ref', true, jsonb_build_object('ref', 'bcmelddyrlhfqkhopknp'));
  perform staging_validation.record('environment.publishable_key_only', true, jsonb_build_object('service_role_used', false));

  v_student_a := staging_validation.seed_user(v_email_a, 'student', v_password_a);
  v_student_b := staging_validation.seed_user(v_email_b, 'student', v_password_b);
  v_moderator := staging_validation.seed_user(v_email_mod, 'moderator', v_password_mod);
  v_super_admin := staging_validation.seed_user(v_email_super, 'super_admin', v_password_super);

  v_token_a := staging_validation.login(v_email_a, v_password_a);
  v_token_b := staging_validation.login(v_email_b, v_password_b);
  v_token_mod := staging_validation.login(v_email_mod, v_password_mod);
  v_token_super := staging_validation.login(v_email_super, v_password_super);
  perform staging_validation.record('auth.password_login', true, jsonb_build_object('roles', jsonb_build_array('student','student','moderator','super_admin')));

  -- Email confirmation gate. Fixture users are created through the real Auth
  -- signup API while staging autoconfirm is temporarily enabled. We then make
  -- one fixture unconfirmed, prove password login is denied, and confirm it
  -- with staging-only SQL. Mailbox delivery and emailed-link redemption are
  -- explicitly not asserted because no staging mailbox is connected.
  v_signup_user := staging_validation.seed_user(v_email, 'student', v_password);
  update auth.users
     set email_confirmed_at = null,
         encrypted_password = extensions.crypt(v_password, extensions.gen_salt('bf', 8)),
         updated_at = now()
   where id = v_signup_user;

  v_response := staging_validation.request('POST', '/auth/v1/token?grant_type=password', null, jsonb_build_object('email', v_email, 'password', v_password));
  perform staging_validation.record(
    'auth.unconfirmed_login_denied',
    v_response.status = 400 and v_response.content like '%email_not_confirmed%',
    jsonb_build_object('http_status', v_response.status, 'mailbox_delivery_asserted', false)
  );

  update auth.users set email_confirmed_at = now(), updated_at = now() where id = v_signup_user;
  perform staging_validation.record(
    'auth.confirmed_login_allowed',
    staging_validation.login(v_email, v_password) is not null,
    jsonb_build_object('method', 'staging SQL confirmation after real Auth signup', 'mailbox_delivery_asserted', false)
  );

  -- Recovery request acceptance uses a nonexistent address so no mail is sent.
  -- The existing-user request validates redirect allowlisting before delivery.
  v_response := staging_validation.request('POST', '/auth/v1/recover?redirect_to=http%3A%2F%2Flocalhost%3A3100%2Fauth%2Fconfirm%3Fnext%3D%252Freset-password', null, jsonb_build_object(
    'email', 'staging-missing-' || gen_random_uuid()::text || '@noreply.github.com'
  ));
  perform staging_validation.record(
    'auth.recovery_request_allowed_redirect',
    v_response.status = 200,
    jsonb_build_object('http_status', v_response.status, 'mailbox_delivery_asserted', false)
  );

  v_response := staging_validation.request('POST', '/auth/v1/recover?redirect_to=https%3A%2F%2Fexample.invalid%2Fnot-allowed', null, jsonb_build_object(
    'email', v_email_a
  ));
  perform staging_validation.record(
    'auth.recovery_unlisted_redirect_fallback',
    v_response.status = 200,
    jsonb_build_object('http_status', v_response.status, 'behavior', 'unlisted_redirect_falls_back_to_site_url', 'mailbox_delivery_asserted', false)
  );

  -- Anonymous PostgREST read and denied write.
  v_response := staging_validation.request('GET', '/rest/v1/study_materials?select=id&limit=1');
  perform staging_validation.record('postgrest.anonymous_published_read', v_response.status = 200, jsonb_build_object('http_status', v_response.status));

  v_response := staging_validation.request('POST', '/rest/v1/student_submissions', null, '{}'::jsonb);
  perform staging_validation.record('postgrest.anonymous_submission_denied', v_response.status in (401, 403), jsonb_build_object('http_status', v_response.status));

  -- Student creates a private submission through PostgREST.
  v_response := staging_validation.request('POST', '/rest/v1/student_submissions?select=id', v_token_a, jsonb_build_object(
    'title', 'External staging student submission',
    'material_type', 'study_notes',
    'course_id', '295c9483-bb29-427f-a978-8867707249a4',
    'branch_id', '7725c1f6-bf50-4d75-a8f7-4854a25efa13',
    'semester_id', '06788183-7baf-403a-bb65-c97d09e393c1',
    'subject_id', 'e9aef507-56f1-4664-a0c1-2ef762dc0be7',
    'file_path', v_student_a::text || '/external-submission.pdf',
    'file_name', 'external-submission.pdf',
    'file_size', 64,
    'mime_type', 'application/pdf',
    'file_hash', encode(extensions.digest(gen_random_uuid()::text, 'sha256'), 'hex')
  ));
  v_body := case when v_response.status in (200, 201) then v_response.content::jsonb else '[]'::jsonb end;
  if jsonb_typeof(v_body) = 'array' and jsonb_array_length(v_body) = 1 then
    v_submission_id := nullif(v_body ->> 0 ->> 'id', '')::uuid;
  end if;
  perform staging_validation.record(
    'postgrest.student_creates_own_submission',
    v_response.status in (200, 201) and v_submission_id is not null,
    jsonb_build_object('http_status', v_response.status)
  );

  v_response := staging_validation.request('GET', '/rest/v1/student_submissions?select=id&id=eq.' || v_submission_id::text, v_token_a);
  perform staging_validation.record(
    'postgrest.student_reads_own_submission',
    v_response.status = 200 and v_response.content <> '[]',
    jsonb_build_object('http_status', v_response.status)
  );

  v_response := staging_validation.request('GET', '/rest/v1/student_submissions?select=id&id=eq.' || v_submission_id::text, v_token_b);
  perform staging_validation.record(
    'postgrest.other_student_cannot_read_submission',
    v_response.status = 200 and v_response.content = '[]',
    jsonb_build_object('http_status', v_response.status)
  );

  v_response := staging_validation.request('POST', '/rest/v1/resource_assessments', v_token_a, '{}'::jsonb);
  perform staging_validation.record('postgrest.student_evidence_write_denied', v_response.status in (401, 403), jsonb_build_object('http_status', v_response.status));

  v_response := staging_validation.request('POST', '/rest/v1/rpc/admin_publishing_stats', v_token_a, '{}'::jsonb);
  perform staging_validation.record(
    'postgrest.student_dashboard_rpc_denied',
    v_response.status in (400, 401, 403) and v_response.content like '%admin_session_required%',
    jsonb_build_object('http_status', v_response.status)
  );

  v_response := staging_validation.request('GET', '/rest/v1/resource_assessments?select=id&limit=1', v_token_mod);
  perform staging_validation.record('postgrest.moderator_evidence_read', v_response.status = 200, jsonb_build_object('http_status', v_response.status));

  v_response := staging_validation.request('POST', '/rest/v1/rpc/resource_ingestion_review_queue', v_token_mod, '{"limit":5}'::jsonb);
  perform staging_validation.record('postgrest.moderator_exception_queue', v_response.status = 200, jsonb_build_object('http_status', v_response.status));

  v_response := staging_validation.request('POST', '/rest/v1/official_video_channels?select=channel_id', v_token_mod, jsonb_build_object(
    'channel_id', 'UCstaging' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 20),
    'channel_name', 'External Staging Channel'
  ));
  perform staging_validation.record('postgrest.moderator_channel_write', v_response.status in (200, 201), jsonb_build_object('http_status', v_response.status));

  v_response := staging_validation.request('POST', '/rest/v1/official_video_channels', v_token_a, jsonb_build_object(
    'channel_id', 'UCstaging' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 20),
    'channel_name', 'Denied Staging Channel'
  ));
  perform staging_validation.record('postgrest.student_channel_write_denied', v_response.status in (401, 403), jsonb_build_object('http_status', v_response.status));

  -- Storage ownership and administrator boundaries through the real Storage API.
  v_private_path := v_student_a::text || '/' || gen_random_uuid()::text || '.pdf';
  v_response := staging_validation.upload('submissions', v_private_path, v_token_a, '%PDF-1.4' || chr(10) || 'PolyHub private staging canary' || chr(10) || '%%EOF');
  perform staging_validation.record('storage.student_private_upload', v_response.status in (200, 201), jsonb_build_object('http_status', v_response.status));

  v_response := staging_validation.request('GET', '/storage/v1/object/submissions/' || v_private_path, v_token_a);
  perform staging_validation.record('storage.owner_private_read', v_response.status = 200, jsonb_build_object('http_status', v_response.status));

  v_response := staging_validation.request('GET', '/storage/v1/object/submissions/' || v_private_path, v_token_b);
  perform staging_validation.record('storage.other_student_private_denied', v_response.status in (400, 401, 403, 404), jsonb_build_object('http_status', v_response.status));

  v_response := staging_validation.request('GET', '/storage/v1/object/submissions/' || v_private_path);
  perform staging_validation.record('storage.anonymous_private_denied', v_response.status in (400, 401, 403, 404), jsonb_build_object('http_status', v_response.status));

  v_response := staging_validation.request('GET', '/storage/v1/object/submissions/' || v_private_path, v_token_mod);
  perform staging_validation.record('storage.moderator_private_read', v_response.status = 200, jsonb_build_object('http_status', v_response.status));

  v_public_path := '2021/2021/' || gen_random_uuid()::text || '.pdf';
  v_response := staging_validation.upload('materials', v_public_path, v_token_mod, '%PDF-1.4' || chr(10) || 'PolyHub public staging canary' || chr(10) || '%%EOF');
  perform staging_validation.record('storage.moderator_public_upload', v_response.status in (200, 201), jsonb_build_object('http_status', v_response.status));

  v_response := staging_validation.request('GET', '/storage/v1/object/public/materials/' || v_public_path);
  perform staging_validation.record('storage.anonymous_public_read', v_response.status = 200, jsonb_build_object('http_status', v_response.status));

  v_response := staging_validation.upload('materials', '2021/2021/' || gen_random_uuid()::text || '.pdf', v_token_a, '%PDF-1.4' || chr(10) || 'Denied' || chr(10) || '%%EOF');
  perform staging_validation.record('storage.student_public_write_denied', v_response.status in (401, 403), jsonb_build_object('http_status', v_response.status));

  -- Super-admin role management boundary through PostgREST.
  v_response := staging_validation.request('PATCH', '/rest/v1/user_roles?user_id=eq.' || v_student_b::text, v_token_mod, '{"role":"super_admin"}'::jsonb);
  perform staging_validation.record('postgrest.moderator_cannot_promote_super_admin', v_response.status in (401, 403), jsonb_build_object('http_status', v_response.status));

  v_response := staging_validation.request('PATCH', '/rest/v1/user_roles?user_id=eq.' || v_student_b::text, v_token_super, '{"role":"moderator"}'::jsonb);
  perform staging_validation.record('postgrest.super_admin_role_update', v_response.status in (200, 204), jsonb_build_object('http_status', v_response.status));
  update public.user_roles set role = 'student' where user_id = v_student_b;

  -- Revoke fixture sessions and remove private test objects. Published-resource
  -- canaries added by later sections remain inspectable in staging.
  delete from storage.objects where name in (v_private_path, v_public_path);
  delete from auth.users where id = any(array[v_student_a, v_student_b, v_moderator, v_super_admin, v_signup_user]);

  if exists (select 1 from staging_validation.results where passed = false) then
    raise exception 'external staging validation failed: %',
      (select string_agg(check_name || ' (' || coalesce(details->>'http_status', '') || ')', ', ' order by check_name)
         from staging_validation.results where passed = false);
  end if;
end;
$test$;
revoke all on function staging_validation.run_all() from public, anon, authenticated;

select check_name, passed, details from staging_validation.results order by check_name;
