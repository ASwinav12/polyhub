-- ============================================================================
-- PolyHub 0013: live SBTE Kerala notifications
--
-- 1. Adds sync/deduplication metadata to university_notifications while keeping
--    every existing column, enum, check and RLS policy intact.
-- 2. Persists sync runs and admin exclusions (so a rejected or deleted scraped
--    item is never resurrected by the next scheduled run).
-- 3. Stores only a SHA-256 hash of CRON_SECRET in notification_sync_auth, which
--    has RLS enabled and zero client privileges. Scheduled syncs authenticate
--    through SECURITY DEFINER RPCs with that secret, or with an admin session.
--    No service-role key is introduced anywhere.
-- 4. ingest_sbte_notifications() validates every item again in SQL (official
--    Kerala HTTPS hosts only), deduplicates by (source_name, external_id),
--    adopts matching manual rows instead of duplicating them, respects admin
--    hides/rejections, and serialises concurrent runs with an advisory lock.
-- ============================================================================

create extension if not exists pgcrypto with schema extensions;

-- ------------------------------------------------------ notification columns ----
alter table public.university_notifications
  add column if not exists external_id text,
  add column if not exists reference_no text,
  add column if not exists upstream_type text,
  add column if not exists content_hash text,
  add column if not exists synced_at timestamptz;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'notifications_external_id_len') then
    alter table public.university_notifications
      add constraint notifications_external_id_len check (external_id is null or char_length(external_id) between 3 and 200);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'notifications_reference_no_len') then
    alter table public.university_notifications
      add constraint notifications_reference_no_len check (reference_no is null or char_length(reference_no) <= 160);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'notifications_upstream_type_valid') then
    alter table public.university_notifications
      add constraint notifications_upstream_type_valid check (upstream_type is null or upstream_type in ('notification', 'news'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'notifications_content_hash_valid') then
    alter table public.university_notifications
      add constraint notifications_content_hash_valid check (content_hash is null or content_hash ~ '^[a-f0-9]{64}$');
  end if;
end;
$$;

create unique index if not exists notifications_source_external_idx
  on public.university_notifications (source_name, external_id)
  where external_id is not null;
create index if not exists notifications_synced_at_idx
  on public.university_notifications (synced_at desc)
  where synced_at is not null;
create index if not exists notifications_reference_trgm_idx
  on public.university_notifications using gin (reference_no extensions.gin_trgm_ops);

-- Allow internal SECURITY DEFINER ingestion; client writes keep the old rules.
create or replace function public.tg_notification_before_insert()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if public.is_internal() then
    return new;
  end if;

  if public.is_admin() then
    if new.status = 'approved' then
      new.is_official := true;
      new.verified_by := coalesce(new.verified_by, auth.uid());
      new.verified_at := coalesce(new.verified_at, now());
    end if;
    return new;
  end if;

  if not public.is_active_user() then
    raise exception 'account_suspended';
  end if;
  new.status := 'pending';
  new.is_official := false;
  new.verified_by := null;
  new.verified_at := null;
  new.submitted_by := auth.uid();
  perform public.assert_rate_limit('notification', 5, 3600);
  return new;
end;
$$;

-- ------------------------------------------------------------ sync tables ----
-- Reachable only by the DB owner (scripts/set-sync-secret.mjs) and SECURITY
-- DEFINER functions. Never store anything secret in app_settings: it is
-- publicly readable by design.
create table if not exists public.notification_sync_auth (
  id boolean primary key default true check (id),
  secret_hash text not null check (secret_hash ~ '^[a-f0-9]{64}$'),
  updated_at timestamptz not null default now()
);

alter table public.notification_sync_auth enable row level security;
revoke all on public.notification_sync_auth from public, anon, authenticated;

create table if not exists public.notification_sync_runs (
  id uuid primary key default gen_random_uuid(),
  status text not null check (status in ('success', 'failed', 'locked')),
  trigger_source text not null check (trigger_source in ('cron', 'admin', 'external')),
  actor_id uuid references public.profiles(id) on delete set null,
  started_at timestamptz not null,
  finished_at timestamptz not null default now(),
  duration_ms integer check (duration_ms is null or duration_ms >= 0),
  pages_fetched integer not null default 0,
  fetched_count integer not null default 0,
  inserted_count integer not null default 0,
  updated_count integer not null default 0,
  unchanged_count integer not null default 0,
  adopted_count integer not null default 0,
  excluded_count integer not null default 0,
  error_code text,
  error_message text,
  details jsonb not null default '{}'::jsonb
);

create index if not exists notification_sync_runs_started_idx
  on public.notification_sync_runs (started_at desc);

alter table public.notification_sync_runs enable row level security;
revoke all on public.notification_sync_runs from public, anon, authenticated;
grant select on public.notification_sync_runs to authenticated;

drop policy if exists notification_sync_runs_read on public.notification_sync_runs;
create policy notification_sync_runs_read on public.notification_sync_runs
  for select to authenticated using ((select public.is_admin()));

create table if not exists public.notification_sync_exclusions (
  source_name text not null,
  external_id text not null,
  title text,
  reason text,
  excluded_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (source_name, external_id)
);

alter table public.notification_sync_exclusions enable row level security;
revoke all on public.notification_sync_exclusions from public, anon, authenticated;
grant select, delete on public.notification_sync_exclusions to authenticated;

drop policy if exists notification_sync_exclusions_read on public.notification_sync_exclusions;
create policy notification_sync_exclusions_read on public.notification_sync_exclusions
  for select to authenticated using ((select public.is_admin()));

drop policy if exists notification_sync_exclusions_delete on public.notification_sync_exclusions;
create policy notification_sync_exclusions_delete on public.notification_sync_exclusions
  for delete to authenticated using ((select public.is_admin()));

-- ------------------------------------------------------------ app_settings ----
insert into public.app_settings (key, value, description) values
  ('notifications.sync_enabled', 'true'::jsonb, 'Allow scheduled SBTE Kerala notification sync runs'),
  ('notifications.sync_mode', '"auto_publish"'::jsonb, 'auto_publish publishes allowlisted SBTE circulars immediately; review queues them as pending'),
  ('notifications.sync_cooldown_minutes', '15'::jsonb, 'Minimum minutes between scheduled SBTE sync runs')
on conflict (key) do nothing;

-- --------------------------------------------------------- internal helpers ----
create or replace function public.notification_sync_secret_matches(p_secret text)
returns boolean
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_hash text;
begin
  if p_secret is null or char_length(p_secret) < 16 or char_length(p_secret) > 256 then
    return false;
  end if;
  select a.secret_hash into v_hash from public.notification_sync_auth a where a.id = true;
  if v_hash is null then
    return false;
  end if;
  return v_hash = encode(extensions.digest(p_secret, 'sha256'), 'hex');
end;
$$;

create or replace function public.notification_sync_status(p_sync_secret text default null)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_is_admin boolean := public.is_admin();
  v_settings jsonb;
  v_last_run jsonb;
  v_last_success timestamptz;
  v_synced_total bigint;
  v_synced_published bigint;
  v_excluded_total bigint;
  v_secret_configured boolean;
begin
  if not v_is_admin and not public.notification_sync_secret_matches(p_sync_secret) then
    raise exception 'forbidden';
  end if;

  select jsonb_object_agg(s.key, s.value) into v_settings
    from public.app_settings s
   where s.key in (
     'notifications.sync_enabled',
     'notifications.sync_mode',
     'notifications.sync_cooldown_minutes'
   );

  select to_jsonb(r) into v_last_run
    from public.notification_sync_runs r
   order by r.started_at desc
   limit 1;

  select max(r.finished_at) into v_last_success
    from public.notification_sync_runs r
   where r.status = 'success';

  select
    count(*),
    count(*) filter (where n.status = 'approved')
  into v_synced_total, v_synced_published
    from public.university_notifications n
   where n.external_id is not null;

  select count(*) into v_excluded_total from public.notification_sync_exclusions;
  select exists (select 1 from public.notification_sync_auth a where a.id = true) into v_secret_configured;

  return jsonb_build_object(
    'enabled', coalesce((v_settings -> 'notifications.sync_enabled') #>> '{}', 'true') = 'true',
    'mode', case
      when v_settings -> 'notifications.sync_mode' = '"review"'::jsonb then 'review'
      else 'auto_publish'
    end,
    'cooldown_minutes', case
      when coalesce(v_settings ->> 'notifications.sync_cooldown_minutes', '') ~ '^\d{1,4}(\.\d+)?$'
        then greatest(0, least(1440, (v_settings ->> 'notifications.sync_cooldown_minutes')::numeric::integer))
      else 15
    end,
    'secret_configured', v_secret_configured,
    'caller_is_admin', v_is_admin,
    'last_success_at', v_last_success,
    'last_run', v_last_run,
    'counts', jsonb_build_object(
      'synced_total', v_synced_total,
      'synced_published', v_synced_published,
      'excluded_total', v_excluded_total
    )
  );
end;
$$;

-- ------------------------------------------------------------- ingestion ----
create or replace function public.ingest_sbte_notifications(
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
  v_trigger text;
  v_started timestamptz;
  v_mode text := 'auto_publish';
  v_reported_status text := coalesce(nullif(p_run ->> 'status', ''), 'success');
  v_run_id uuid;
  v_item jsonb;
  v_existing public.university_notifications%rowtype;
  v_ext_id text;
  v_source_url text;
  v_full_title text;
  v_title text;
  v_body text;
  v_category public.notification_category;
  v_published_on date;
  v_reference_no text;
  v_upstream_type text;
  v_content_hash text;
  v_norm_title text;
  v_hidden_by_admin boolean;
  v_inserted integer := 0;
  v_updated integer := 0;
  v_unchanged integer := 0;
  v_adopted integer := 0;
  v_excluded integer := 0;
  v_fetched integer := 0;
  v_pages integer := 0;
  v_duration integer;
begin
  if v_is_admin then
    v_trigger := 'admin';
  elsif public.notification_sync_secret_matches(p_sync_secret) then
    v_trigger := case when coalesce(p_run ->> 'trigger_source', '') = 'external' then 'external' else 'cron' end;
  else
    raise exception 'forbidden';
  end if;

  -- Parse caller-supplied timing only after authorisation and clamp it so a
  -- caller cannot backdate or future-date the run history.
  v_started := now();
  if coalesce(p_run ->> 'started_at', '') <> '' then
    begin
      v_started := least(now(), greatest(now() - interval '10 minutes', (p_run ->> 'started_at')::timestamptz));
    exception when others then
      v_started := now();
    end;
  end if;

  -- Serialise cron + manual syncs; the second caller exits without writing.
  if not pg_try_advisory_xact_lock(hashtext('polyhub:sbte_notification_sync')) then
    return jsonb_build_object(
      'status', 'locked',
      'reason', 'sync_in_progress',
      'run_id', null,
      'fetched', 0, 'inserted', 0, 'updated', 0, 'unchanged', 0, 'adopted', 0, 'excluded', 0,
      'mode', v_mode
    );
  end if;

  perform set_config('polyhub.internal', 'on', true);

  select case when s.value = '"review"'::jsonb then 'review' else 'auto_publish' end
    into v_mode
    from public.app_settings s
   where s.key = 'notifications.sync_mode';
  v_mode := coalesce(v_mode, 'auto_publish');

  v_pages := case
    when coalesce(p_run ->> 'pages_fetched', '') ~ '^\d+$'
      then least(10, (p_run ->> 'pages_fetched')::integer)
    else 0
  end;
  if p_items is not null and jsonb_typeof(p_items) = 'array' then
    v_fetched := jsonb_array_length(p_items);
  end if;
  if v_fetched > 100 then
    raise exception 'invalid_payload';
  end if;

  -- Upstream fetch/parse failure: record it for admins and touch nothing else.
  if v_reported_status = 'failed' then
    insert into public.notification_sync_runs (
      status, trigger_source, actor_id, started_at, finished_at, duration_ms,
      pages_fetched, fetched_count, error_code, error_message, details
    ) values (
      'failed', v_trigger, v_uid, v_started, now(),
      greatest(0, floor(extract(epoch from (now() - v_started)) * 1000))::integer,
      v_pages, 0,
      left(coalesce(nullif(p_run ->> 'error_code', ''), 'upstream_error'), 80),
      left(coalesce(nullif(p_run ->> 'error_message', ''), 'Upstream fetch failed'), 500),
      coalesce(p_run -> 'details', '{}'::jsonb)
    )
    returning id into v_run_id;

    insert into public.moderation_logs (actor_id, action, target_type, target_id, details)
    values (
      v_uid, 'notification_sync_failed', 'notification', null,
      jsonb_build_object(
        'run_id', v_run_id,
        'trigger', v_trigger,
        'error_code', coalesce(p_run ->> 'error_code', 'upstream_error')
      )
    );

    return jsonb_build_object(
      'status', 'failed',
      'run_id', v_run_id,
      'error_code', coalesce(p_run ->> 'error_code', 'upstream_error'),
      'fetched', 0, 'inserted', 0, 'updated', 0, 'unchanged', 0, 'adopted', 0, 'excluded', 0,
      'mode', v_mode
    );
  end if;

  if p_items is null or jsonb_typeof(p_items) <> 'array' or v_fetched = 0 then
    raise exception 'invalid_payload';
  end if;

  for v_item in select value from jsonb_array_elements(p_items)
  loop
    v_ext_id := left(btrim(coalesce(v_item ->> 'externalId', '')), 200);
    v_source_url := btrim(coalesce(v_item ->> 'sourceUrl', ''));
    v_full_title := regexp_replace(btrim(coalesce(v_item ->> 'fullTitle', v_item ->> 'title', '')), '\s+', ' ', 'g');
    v_title := left(regexp_replace(btrim(coalesce(v_item ->> 'title', '')), '\s+', ' ', 'g'), 240);
    v_body := nullif(left(coalesce(v_item ->> 'body', ''), 20000), '');
    v_reference_no := nullif(left(btrim(coalesce(v_item ->> 'referenceNo', '')), 160), '');
    v_upstream_type := case when v_item ->> 'upstreamType' = 'news' then 'news' else 'notification' end;

    -- Re-validate in SQL: only SBTE identifiers on official Kerala HTTPS hosts.
    if v_ext_id !~ '^sbte:[a-z0-9:-]{3,190}$'
       or v_source_url !~ '^https://([a-z0-9-]+\.)?(sbte\.kerala\.gov\.in|sitttrkerala\.ac\.in|dtekerala\.gov\.in|tekerala\.org)(/|$)'
       or char_length(v_title) < 5 then
      v_excluded := v_excluded + 1;
      continue;
    end if;

    begin
      v_category := coalesce(v_item ->> 'category', 'other')::public.notification_category;
    exception when invalid_text_representation then
      v_category := 'other';
    end;

    v_published_on := null;
    if coalesce(v_item ->> 'publishedOn', '') ~ '^\d{4}-\d{2}-\d{2}$' then
      begin
        v_published_on := (v_item ->> 'publishedOn')::date;
      exception when datetime_field_overflow or invalid_datetime_format then
        v_published_on := null;
      end;
    end if;

    v_content_hash := lower(coalesce(v_item ->> 'contentHash', ''));
    if v_content_hash !~ '^[a-f0-9]{64}$' then
      v_content_hash := encode(
        extensions.digest(
          jsonb_build_array(lower(v_full_title), v_category::text, coalesce(v_published_on::text, ''), coalesce(v_reference_no, ''), v_source_url, v_upstream_type)::text,
          'sha256'
        ),
        'hex'
      );
    end if;

    if exists (
      select 1 from public.notification_sync_exclusions x
       where x.source_name = 'SBTE Kerala' and x.external_id = v_ext_id
    ) then
      v_excluded := v_excluded + 1;
      continue;
    end if;

    select * into v_existing
      from public.university_notifications n
     where n.source_name = 'SBTE Kerala' and n.external_id = v_ext_id
     for update;

    if not found then
      -- Adopt a manually published or community-submitted copy of the same
      -- circular instead of creating a duplicate on first sync.
      v_norm_title := lower(left(v_full_title, 240));
      select * into v_existing
        from public.university_notifications n
       where n.external_id is null
         and n.status <> 'rejected'
         and (
           n.source_url = v_source_url
           or (
             n.published_on is not null and n.published_on = v_published_on
             and (
               lower(regexp_replace(btrim(n.title), '\s+', ' ', 'g')) = v_norm_title
               or (
                 v_reference_no is not null and n.reference_no is not null
                 and lower(btrim(n.reference_no)) = lower(v_reference_no)
               )
             )
           )
         )
       order by n.created_at asc
       limit 1
       for update;

      if found then
        update public.university_notifications
           set external_id = v_ext_id,
               reference_no = coalesce(v_reference_no, reference_no),
               published_on = coalesce(v_published_on, published_on),
               upstream_type = v_upstream_type,
               content_hash = v_content_hash,
               synced_at = now()
         where id = v_existing.id;
        v_adopted := v_adopted + 1;
        continue;
      end if;

      insert into public.university_notifications (
        title, body, category, source_url, source_name, published_on,
        is_official, status, submitted_by, verified_by, verified_at,
        external_id, reference_no, upstream_type, content_hash, synced_at
      ) values (
        v_title, v_body, v_category, v_source_url, 'SBTE Kerala', v_published_on,
        true,
        case when v_mode = 'auto_publish' then 'approved'::public.content_status else 'pending'::public.content_status end,
        null, null,
        case when v_mode = 'auto_publish' then now() else null end,
        v_ext_id, v_reference_no, v_upstream_type, v_content_hash, now()
      );
      v_inserted := v_inserted + 1;
      continue;
    end if;

    -- Never resurrect a circular an administrator rejected.
    if v_existing.status = 'rejected' then
      v_excluded := v_excluded + 1;
      continue;
    end if;

    -- `admin_moderate_content('hide')` sets status='pending' + admin_note while
    -- keeping verified_by; an unreviewed review-mode item has neither.
    v_hidden_by_admin :=
      v_existing.status = 'pending'
      and v_existing.submitted_by is null
      and (v_existing.verified_by is not null or v_existing.admin_note is not null);

    if v_existing.content_hash is distinct from v_content_hash then
      update public.university_notifications
         set title = v_title,
             body = v_body,
             category = v_category,
             source_url = v_source_url,
             published_on = v_published_on,
             reference_no = v_reference_no,
             upstream_type = v_upstream_type,
             content_hash = v_content_hash,
             synced_at = now(),
             status = case
               when v_hidden_by_admin or submitted_by is not null then status
               when v_mode = 'auto_publish' then 'approved'::public.content_status
               else status
             end,
             is_official = case when submitted_by is null then true else is_official end
       where id = v_existing.id;
      v_updated := v_updated + 1;
    elsif v_existing.status = 'pending'
      and v_existing.submitted_by is null
      and not v_hidden_by_admin
      and v_mode = 'auto_publish' then
      -- Operator switched from review mode to auto_publish.
      update public.university_notifications
         set status = 'approved', is_official = true, verified_at = coalesce(verified_at, now()), synced_at = now()
       where id = v_existing.id;
      v_updated := v_updated + 1;
    else
      update public.university_notifications
         set synced_at = now()
       where id = v_existing.id;
      v_unchanged := v_unchanged + 1;
    end if;
  end loop;

  v_duration := greatest(0, floor(extract(epoch from (now() - v_started)) * 1000))::integer;

  insert into public.notification_sync_runs (
    status, trigger_source, actor_id, started_at, finished_at, duration_ms,
    pages_fetched, fetched_count, inserted_count, updated_count, unchanged_count,
    adopted_count, excluded_count, details
  ) values (
    'success', v_trigger, v_uid, v_started, now(), v_duration,
    v_pages, v_fetched, v_inserted, v_updated, v_unchanged,
    v_adopted, v_excluded, coalesce(p_run -> 'details', '{}'::jsonb)
  )
  returning id into v_run_id;

  if v_inserted + v_updated + v_adopted > 0 then
    insert into public.moderation_logs (actor_id, action, target_type, target_id, details)
    values (
      v_uid, 'notification_sync', 'notification', null,
      jsonb_build_object(
        'run_id', v_run_id,
        'trigger', v_trigger,
        'mode', v_mode,
        'inserted', v_inserted,
        'updated', v_updated,
        'adopted', v_adopted
      )
    );
  end if;

  return jsonb_build_object(
    'status', 'success',
    'run_id', v_run_id,
    'fetched', v_fetched,
    'inserted', v_inserted,
    'updated', v_updated,
    'unchanged', v_unchanged,
    'adopted', v_adopted,
    'excluded', v_excluded,
    'mode', v_mode
  );
end;
$$;

-- ------------------------------------- exclusions on admin reject / delete ----
create or replace function public.admin_review_notification(
  p_notification_id uuid,
  p_action text,
  p_note text default null
)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_notification public.university_notifications%rowtype;
begin
  if not public.is_admin() then
    raise exception 'forbidden';
  end if;
  if p_action not in ('approve', 'reject') then
    raise exception 'invalid_action';
  end if;

  select * into v_notification from public.university_notifications where id = p_notification_id;
  if not found then
    raise exception 'notification_not_found';
  end if;

  perform set_config('polyhub.internal', 'on', true);

  if p_action = 'approve' then
    delete from public.notification_sync_exclusions
     where v_notification.external_id is not null
       and source_name = v_notification.source_name
       and external_id = v_notification.external_id;

    update public.university_notifications
       set status = 'approved', is_official = true, verified_by = auth.uid(), verified_at = now(), admin_note = p_note
     where id = p_notification_id;
  else
    update public.university_notifications
       set status = 'rejected', admin_note = p_note
     where id = p_notification_id;

    if v_notification.external_id is not null then
      insert into public.notification_sync_exclusions (source_name, external_id, title, reason, excluded_by)
      values (v_notification.source_name, v_notification.external_id, left(v_notification.title, 240), p_note, auth.uid())
      on conflict (source_name, external_id) do nothing;
    end if;
  end if;

  insert into public.moderation_logs (actor_id, action, target_type, target_id, details)
  values (auth.uid(), 'notification_' || p_action, 'notification', p_notification_id,
          jsonb_build_object('note', p_note));

  if v_notification.submitted_by is not null and v_notification.submitted_by <> auth.uid() then
    insert into public.user_notifications (user_id, type, title, body, link)
    values (v_notification.submitted_by, 'notification_' || p_action,
            case when p_action = 'approve' then 'Your notification was verified and published'
                 else 'Your notification was not published' end,
            coalesce(left(p_note, 300), left(v_notification.title, 120)),
            '/notifications/' || p_notification_id::text);
  end if;
end;
$$;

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
        delete from public.important_questions where id = p_target_id;
      else
        raise exception 'invalid_action';
      end if;
  end case;

  if not found then
    raise exception 'content_not_found';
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

-- ------------------------------------------------------------- global search ----
create or replace function public.global_search(p_query text, p_limit integer default 20)
returns table (
  kind text,
  id uuid,
  title text,
  subtitle text,
  subject_code text,
  semester_number smallint,
  branch_name text,
  url text,
  created_at timestamptz
)
language sql stable security definer set search_path = ''
as $$
  with q as (select '%' || btrim(coalesce(p_query, '')) || '%' as pat)
  select * from (
    select 'material'::text as kind, m.id, m.title, coalesce(m.description, '') as subtitle,
           m.subject_code, s.number as semester_number, b.name as branch_name,
           '/materials/' || m.id::text as url, m.created_at
      from public.study_materials m
      left join public.semesters s on s.id = m.semester_id
      left join public.branches b on b.id = m.branch_id, q
     where m.is_published
       and (m.title ilike q.pat or m.description ilike q.pat or m.subject_code ilike q.pat)
    union all
    select 'paper', p.id, p.title, coalesce(p.description, ''), p.subject_code, s.number, b.name,
           '/question-papers/' || p.id::text, p.created_at
      from public.previous_year_papers p
      left join public.semesters s on s.id = p.semester_id
      left join public.branches b on b.id = p.branch_id, q
     where p.is_published
       and (p.title ilike q.pat or p.description ilike q.pat or p.subject_code ilike q.pat)
    union all
    select 'important_question', i.id, i.title, coalesce(i.description, ''), i.subject_code, s.number, b.name,
           '/important-questions/' || i.id::text, i.created_at
      from public.important_questions i
      left join public.semesters s on s.id = i.semester_id
      left join public.branches b on b.id = i.branch_id, q
     where i.is_published
       and (i.title ilike q.pat or i.description ilike q.pat or i.subject_code ilike q.pat)
    union all
    select 'video', v.id, v.title, coalesce(v.description, ''), null::text, s.number, b.name,
           '/videos/' || v.id::text, v.created_at
      from public.educational_videos v
      left join public.semesters s on s.id = v.semester_id
      left join public.branches b on b.id = v.branch_id, q
     where v.status = 'approved'
       and (v.title ilike q.pat or v.description ilike q.pat)
    union all
    select 'notification', n.id, n.title, left(coalesce(n.body, ''), 160), null::text, null::smallint, null::text,
           '/notifications/' || n.id::text, n.created_at
      from public.university_notifications n, q
     where n.status = 'approved'
       and (n.title ilike q.pat or n.body ilike q.pat or n.reference_no ilike q.pat)
    union all
    select 'doubt', d.id, d.title, left(d.body, 160), null::text, s.number, b.name,
           '/doubts/' || d.id::text, d.created_at
      from public.doubt_questions d
      left join public.semesters s on s.id = d.semester_id
      left join public.branches b on b.id = d.branch_id, q
     where auth.uid() is not null and not d.is_hidden
       and (d.title ilike q.pat or d.body ilike q.pat)
  ) r
  order by created_at desc
  limit greatest(1, least(coalesce(p_limit, 20), 50));
$$;

-- ------------------------------------------------------------------ grants ----
revoke all on function
  public.tg_notification_before_insert(),
  public.notification_sync_secret_matches(text),
  public.notification_sync_status(text),
  public.ingest_sbte_notifications(jsonb, jsonb, text)
from public, anon, authenticated;

-- Both RPCs enforce is_admin() OR the hashed sync secret internally. Granting
-- EXECUTE to anon lets the cron route call them with the publishable key only.
grant execute on function
  public.notification_sync_status(text),
  public.ingest_sbte_notifications(jsonb, jsonb, text)
to anon, authenticated;
