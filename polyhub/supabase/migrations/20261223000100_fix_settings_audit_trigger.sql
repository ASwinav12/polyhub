-- Fix: tg_log_admin_change() referenced OLD.id / NEW.id unconditionally.
-- public.app_settings is keyed by `key` (text) and has no `id` column, so the
-- settings_log_admin_change trigger raised 42703 on every UPDATE/DELETE of
-- app_settings by an admin, aborting the write. That made the Admin Ingestion
-- panel's "Storage / publishing mode" (and every other app_settings upsert,
-- including notification sync settings) fail with a generic error even for
-- super admins. INSERTs were unaffected because the trigger only fires on
-- UPDATE/DELETE.
--
-- The function now derives target_id only when the row actually has an `id`
-- field (all other audited tables do) and records the setting key plus the
-- old/new values in `details` for keyed tables such as app_settings.
create or replace function public.tg_log_admin_change()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_record jsonb;
  v_target_id uuid;
begin
  if v_actor is not null and not public.is_internal() and public.is_admin() then
    v_record := to_jsonb(case when tg_op = 'DELETE' then old else new end);
    if v_record ? 'id' and nullif(v_record ->> 'id', '') is not null then
      v_target_id := (v_record ->> 'id')::uuid;
    else
      v_target_id := null;
    end if;
    insert into public.moderation_logs (actor_id, action, target_type, target_id, details)
    values (
      v_actor,
      tg_table_name || '_' || lower(tg_op),
      tg_table_name,
      v_target_id,
      case
        -- Keyed tables (e.g. app_settings) have no uuid id: audit by key/value.
        when tg_op = 'UPDATE' and not (v_record ? 'id') then
          jsonb_build_object(
            'key', v_record ->> 'key',
            'old_value', to_jsonb(old) -> 'value',
            'new_value', to_jsonb(new) -> 'value'
          )
        when tg_op = 'UPDATE' then (
          select coalesce(jsonb_agg(k), '[]'::jsonb)
            from jsonb_object_keys(to_jsonb(new)) k
           where to_jsonb(new) -> k is distinct from to_jsonb(old) -> k
        )
        when tg_op = 'INSERT' and to_jsonb(new) ? 'title' then
          jsonb_build_object('title', to_jsonb(new) -> 'title')
        else '{}'::jsonb
      end
    );
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;
