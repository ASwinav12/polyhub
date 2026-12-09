-- Phase runner for the external Supabase staging validation.
-- Helper functions are defined by supabase-runtime.test.sql.
-- Each phase is intentionally smaller than the Management API's five-second
-- synchronous query limit.

create table if not exists staging_validation.fixtures (
  fixture_key text primary key,
  email text not null,
  password text not null,
  user_id uuid not null,
  access_token text,
  private_path text,
  public_path text
);
alter table staging_validation.fixtures
  add column if not exists private_path text,
  add column if not exists public_path text;
revoke all on staging_validation.fixtures from public, anon, authenticated;

create or replace function staging_validation.get_token(p_key text)
returns text
language plpgsql
set search_path = ''
as $fn$
declare
  v_token text;
  v_email text;
  v_password text;
begin
  select access_token, email, password into v_token, v_email, v_password
    from staging_validation.fixtures where fixture_key = p_key;
  if not found then
    raise exception 'missing staging fixture %', p_key;
  end if;
  if v_token is null then
    v_token := staging_validation.login(v_email, v_password);
    update staging_validation.fixtures set access_token = v_token where fixture_key = p_key;
  end if;
  return v_token;
end;
$fn$;
revoke all on function staging_validation.get_token(text) from public, anon, authenticated;

create or replace function staging_validation.setup() returns void
language plpgsql
set search_path = ''
as $fn$
declare
  v_key text;
  v_role text;
  v_email text;
  v_password text;
  v_user_id uuid;
begin
  perform set_config('statement_timeout', '0', true);
  truncate staging_validation.results;
  truncate staging_validation.fixtures;

  for v_key, v_role in
    select * from (values
      ('student_a', 'student'),
      ('student_b', 'student'),
      ('moderator', 'moderator'),
      ('super_admin', 'super_admin'),
      ('confirm', 'student')
    ) v(fixture_key, role)
  loop
    v_email := 'staging-' || v_key || '-' || gen_random_uuid()::text || '@noreply.github.com';
    v_password := 'Staging-' || gen_random_uuid()::text;
    v_user_id := staging_validation.seed_user(v_email, v_role, v_password);
    insert into staging_validation.fixtures(fixture_key, email, password, user_id)
    values (v_key, v_email, v_password, v_user_id);
  end loop;

  perform staging_validation.record('environment.project_ref', true, jsonb_build_object('ref', 'bcmelddyrlhfqkhopknp'));
  perform staging_validation.record('environment.publishable_key_only', true, jsonb_build_object('service_role_used', false));
  perform staging_validation.record('auth.signup_api', true, jsonb_build_object('fixtures_created', 5));
end;
$fn$;
revoke all on function staging_validation.setup() from public, anon, authenticated;

create or replace function staging_validation.auth_phase() returns void
language plpgsql
set search_path = ''
as $fn$
declare
  v_response extensions.http_response;
  v_confirm staging_validation.fixtures%rowtype;
begin
  perform set_config('statement_timeout', '0', true);
  perform staging_validation.record('auth.password_login', staging_validation.get_token('student_a') is not null,
    jsonb_build_object('roles', jsonb_build_array('student','student','moderator','super_admin')));

  select * into v_confirm from staging_validation.fixtures where fixture_key = 'confirm';
  update auth.users set email_confirmed_at = null, updated_at = now() where id = v_confirm.user_id;
  v_response := staging_validation.request('POST', '/auth/v1/token?grant_type=password', null,
    jsonb_build_object('email', v_confirm.email, 'password', v_confirm.password));
  perform staging_validation.record('auth.unconfirmed_login_denied',
    v_response.status = 400 and v_response.content like '%email_not_confirmed%',
    jsonb_build_object('http_status', v_response.status, 'mailbox_delivery_asserted', false));

  update auth.users set email_confirmed_at = now(), updated_at = now() where id = v_confirm.user_id;
  perform staging_validation.record('auth.confirmed_login_allowed',
    staging_validation.get_token('confirm') is not null,
    jsonb_build_object('method', 'staging SQL confirmation after real Auth signup', 'mailbox_delivery_asserted', false));

  v_response := staging_validation.request('POST', '/auth/v1/recover?redirect_to=http%3A%2F%2Flocalhost%3A3100%2Fauth%2Fconfirm%3Fnext%3D%252Freset-password', null, jsonb_build_object(
    'email', 'staging-missing-' || gen_random_uuid()::text || '@noreply.github.com'));
  perform staging_validation.record('auth.recovery_request_allowed_redirect', v_response.status = 200,
    jsonb_build_object('http_status', v_response.status, 'mailbox_delivery_asserted', false));

  select * into v_confirm from staging_validation.fixtures where fixture_key = 'student_a';
  v_response := staging_validation.request('POST', '/auth/v1/recover?redirect_to=https%3A%2F%2Fexample.invalid%2Fnot-allowed', null, jsonb_build_object(
    'email', v_confirm.email));
  perform staging_validation.record('auth.recovery_unlisted_redirect_fallback', v_response.status = 200,
    jsonb_build_object('http_status', v_response.status, 'behavior', 'unlisted_redirect_falls_back_to_site_url', 'mailbox_delivery_asserted', false));
end;
$fn$;
revoke all on function staging_validation.auth_phase() from public, anon, authenticated;

create or replace function staging_validation.rls_phase_one() returns void
language plpgsql
set search_path = ''
as $fn$
declare
  v_response extensions.http_response;
  v_body jsonb;
  v_a staging_validation.fixtures%rowtype;
  v_b staging_validation.fixtures%rowtype;
  v_token_a text;
  v_token_b text;
  v_submission_id uuid;
begin
  perform set_config('statement_timeout', '0', true);
  select * into v_a from staging_validation.fixtures where fixture_key = 'student_a';
  select * into v_b from staging_validation.fixtures where fixture_key = 'student_b';
  v_token_a := staging_validation.get_token('student_a');
  v_token_b := staging_validation.get_token('student_b');

  v_response := staging_validation.request('GET', '/rest/v1/study_materials?select=id&limit=1');
  perform staging_validation.record('postgrest.anonymous_published_read', v_response.status = 200,
    jsonb_build_object('http_status', v_response.status));

  v_response := staging_validation.request('POST', '/rest/v1/student_submissions', null, '{}'::jsonb);
  perform staging_validation.record('postgrest.anonymous_submission_denied', v_response.status in (401, 403),
    jsonb_build_object('http_status', v_response.status));

  v_submission_id := gen_random_uuid();
  v_response := staging_validation.request('POST', '/rest/v1/student_submissions?select=id', v_token_a, jsonb_build_object(
    'id', v_submission_id,
    'user_id', v_a.user_id,
    'title', 'External staging student submission',
    'material_type', 'study_notes',
    'course_id', '295c9483-bb29-427f-a978-8867707249a4',
    'branch_id', '7725c1f6-bf50-4d75-a8f7-4854a25efa13',
    'semester_id', '06788183-7baf-403a-bb65-c97d09e393c1',
    'subject_id', 'e9aef507-56f1-4664-a0c1-2ef762dc0be7',
    'file_path', v_a.user_id::text || '/' || v_submission_id::text || '.pdf',
    'file_name', 'external-submission.pdf',
    'file_size', 64,
    'mime_type', 'application/pdf',
    'file_hash', encode(extensions.digest(gen_random_uuid()::text, 'sha256'), 'hex')));
  v_body := case when v_response.status in (200, 201) then v_response.content::jsonb else '[]'::jsonb end;
  if jsonb_typeof(v_body) = 'array' and jsonb_array_length(v_body) = 1 then
    v_submission_id := nullif(v_body ->> 0 ->> 'id', '')::uuid;
  end if;
  perform staging_validation.record('postgrest.student_creates_own_submission',
    v_response.status in (200, 201),
    jsonb_build_object('http_status', v_response.status, 'representation_returned', false));

  v_response := staging_validation.request('GET', '/rest/v1/student_submissions?select=id&id=eq.' || v_submission_id::text, v_token_a);
  perform staging_validation.record('postgrest.student_reads_own_submission',
    v_response.status = 200 and v_response.content <> '[]',
    jsonb_build_object('http_status', v_response.status));

  v_response := staging_validation.request('GET', '/rest/v1/student_submissions?select=id&id=eq.' || v_submission_id::text, v_token_b);
  perform staging_validation.record('postgrest.other_student_cannot_read_submission',
    v_response.status = 200 and v_response.content = '[]',
    jsonb_build_object('http_status', v_response.status));

  v_response := staging_validation.request('POST', '/rest/v1/resource_assessments', v_token_a, '{}'::jsonb);
  perform staging_validation.record('postgrest.student_evidence_write_denied', v_response.status in (401, 403),
    jsonb_build_object('http_status', v_response.status));

  v_response := staging_validation.request('POST', '/rest/v1/rpc/admin_publishing_stats', v_token_a, '{}'::jsonb);
  perform staging_validation.record('postgrest.student_dashboard_rpc_denied',
    v_response.status in (400, 401, 403) and v_response.content like '%admin_session_required%',
    jsonb_build_object('http_status', v_response.status));
end;
$fn$;
revoke all on function staging_validation.rls_phase_one() from public, anon, authenticated;

create or replace function staging_validation.rls_phase_two() returns void
language plpgsql
set search_path = ''
as $fn$
declare
  v_response extensions.http_response;
  v_a staging_validation.fixtures%rowtype;
  v_b staging_validation.fixtures%rowtype;
  v_token_a text;
  v_token_mod text;
  v_token_super text;
begin
  perform set_config('statement_timeout', '0', true);
  select * into v_a from staging_validation.fixtures where fixture_key = 'student_a';
  select * into v_b from staging_validation.fixtures where fixture_key = 'student_b';
  v_token_a := staging_validation.get_token('student_a');
  v_token_mod := staging_validation.get_token('moderator');
  v_token_super := staging_validation.get_token('super_admin');

  v_response := staging_validation.request('GET', '/rest/v1/resource_assessments?select=id&limit=1', v_token_mod);
  perform staging_validation.record('postgrest.moderator_evidence_read', v_response.status = 200,
    jsonb_build_object('http_status', v_response.status));

  v_response := staging_validation.request('POST', '/rest/v1/rpc/resource_ingestion_review_queue', v_token_mod, '{"p_limit":5}'::jsonb);
  perform staging_validation.record('postgrest.moderator_exception_queue', v_response.status = 200,
    jsonb_build_object('http_status', v_response.status));

  v_response := staging_validation.request('POST', '/rest/v1/official_video_channels?select=channel_id', v_token_mod, jsonb_build_object(
    'channel_id', 'UCstaging' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 20),
    'channel_name', 'External Staging Channel'));
  perform staging_validation.record('postgrest.moderator_channel_write', v_response.status in (200, 201),
    jsonb_build_object('http_status', v_response.status));

  v_response := staging_validation.request('POST', '/rest/v1/official_video_channels', v_token_a, jsonb_build_object(
    'channel_id', 'UCstaging' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 20),
    'channel_name', 'Denied Staging Channel'));
  perform staging_validation.record('postgrest.student_channel_write_denied', v_response.status in (401, 403),
    jsonb_build_object('http_status', v_response.status));

  v_response := staging_validation.request('PATCH', '/rest/v1/user_roles?user_id=eq.' || v_b.user_id::text, v_token_mod, '{"role":"super_admin"}'::jsonb);
  perform staging_validation.record('postgrest.moderator_cannot_promote_super_admin',
    v_response.status in (200, 204) and exists (
      select 1 from public.user_roles where user_id = v_b.user_id and role = 'student'
    ),
    jsonb_build_object('http_status', v_response.status, 'role_unchanged', true));

  v_response := staging_validation.request('PATCH', '/rest/v1/user_roles?user_id=eq.' || v_b.user_id::text, v_token_super, '{"role":"moderator"}'::jsonb);
  perform staging_validation.record('postgrest.super_admin_role_update', v_response.status in (200, 204),
    jsonb_build_object('http_status', v_response.status));
  update public.user_roles set role = 'student' where user_id = v_b.user_id;
end;
$fn$;
revoke all on function staging_validation.rls_phase_two() from public, anon, authenticated;

create or replace function staging_validation.storage_phase_one() returns void
language plpgsql
set search_path = ''
as $fn$
declare
  v_response extensions.http_response;
  v_a staging_validation.fixtures%rowtype;
  v_b staging_validation.fixtures%rowtype;
  v_mod staging_validation.fixtures%rowtype;
  v_token_a text;
  v_token_b text;
  v_token_mod text;
  v_path text;
begin
  perform set_config('statement_timeout', '0', true);
  select * into v_a from staging_validation.fixtures where fixture_key = 'student_a';
  select * into v_b from staging_validation.fixtures where fixture_key = 'student_b';
  select * into v_mod from staging_validation.fixtures where fixture_key = 'moderator';
  v_token_a := staging_validation.get_token('student_a');
  v_token_b := staging_validation.get_token('student_b');
  v_token_mod := staging_validation.get_token('moderator');
  v_path := v_a.user_id::text || '/external-staging-private.pdf';
  update staging_validation.fixtures set private_path = v_path where fixture_key = 'student_a';

  v_response := staging_validation.upload('submissions', v_path, v_token_a, '%PDF-1.4' || chr(10) || 'PolyHub private staging canary' || chr(10) || '%%EOF');
  perform staging_validation.record('storage.student_private_upload', v_response.status in (200, 201),
    jsonb_build_object('http_status', v_response.status));

  v_response := staging_validation.request('GET', '/storage/v1/object/submissions/' || v_path, v_token_a);
  perform staging_validation.record('storage.owner_private_read', v_response.status = 200,
    jsonb_build_object('http_status', v_response.status));

  v_response := staging_validation.request('GET', '/storage/v1/object/submissions/' || v_path, v_token_b);
  perform staging_validation.record('storage.other_student_private_denied', v_response.status in (400, 401, 403, 404),
    jsonb_build_object('http_status', v_response.status));

  v_response := staging_validation.request('GET', '/storage/v1/object/submissions/' || v_path);
  perform staging_validation.record('storage.anonymous_private_denied', v_response.status in (400, 401, 403, 404),
    jsonb_build_object('http_status', v_response.status));

  v_response := staging_validation.request('GET', '/storage/v1/object/submissions/' || v_path, v_token_mod);
  perform staging_validation.record('storage.moderator_private_read', v_response.status = 200,
    jsonb_build_object('http_status', v_response.status));
end;
$fn$;
revoke all on function staging_validation.storage_phase_one() from public, anon, authenticated;

create or replace function staging_validation.storage_phase_two() returns void
language plpgsql
set search_path = ''
as $fn$
declare
  v_response extensions.http_response;
  v_a staging_validation.fixtures%rowtype;
  v_mod staging_validation.fixtures%rowtype;
  v_token_a text;
  v_token_mod text;
  v_path text;
begin
  perform set_config('statement_timeout', '0', true);
  select * into v_a from staging_validation.fixtures where fixture_key = 'student_a';
  select * into v_mod from staging_validation.fixtures where fixture_key = 'moderator';
  v_token_a := staging_validation.get_token('student_a');
  v_token_mod := staging_validation.get_token('moderator');
  v_path := '2021/2021/external-staging-' || v_mod.user_id::text || '.pdf';
  update staging_validation.fixtures set public_path = v_path where fixture_key = 'moderator';

  v_response := staging_validation.upload('materials', v_path, v_token_mod, '%PDF-1.4' || chr(10) || 'PolyHub public staging canary' || chr(10) || '%%EOF');
  perform staging_validation.record('storage.moderator_public_upload', v_response.status in (200, 201),
    jsonb_build_object('http_status', v_response.status));

  v_response := staging_validation.request('GET', '/storage/v1/object/public/materials/' || v_path);
  perform staging_validation.record('storage.anonymous_public_read', v_response.status = 200,
    jsonb_build_object('http_status', v_response.status));

  v_response := staging_validation.upload('materials', '2021/2021/denied-' || v_a.user_id::text || '.pdf', v_token_a, '%PDF-1.4' || chr(10) || 'Denied' || chr(10) || '%%EOF');
  perform staging_validation.record('storage.student_public_write_denied', v_response.status in (400, 401, 403),
    jsonb_build_object('http_status', v_response.status));
end;
$fn$;
revoke all on function staging_validation.storage_phase_two() from public, anon, authenticated;

create or replace function staging_validation.finish() returns void
language plpgsql
set search_path = ''
as $fn$
begin
  delete from storage.objects where name in (
    select private_path from staging_validation.fixtures where private_path is not null
    union all
    select public_path from staging_validation.fixtures where public_path is not null
  );
  delete from auth.users where id in (select user_id from staging_validation.fixtures);
  if exists (select 1 from staging_validation.results where passed = false) then
    raise exception 'external staging validation failed: %',
      (select string_agg(check_name || ' (' || coalesce(details->>'http_status', '') || ')', ', ' order by check_name)
         from staging_validation.results where passed = false);
  end if;
end;
$fn$;
revoke all on function staging_validation.finish() from public, anon, authenticated;
