-- ============================================================================
-- PolyHub 0011: storage re-upload policy and notification column guard
--
-- 1. A student who edits a pending submission re-uploads the file to the same
--    path (upsert). Storage requires an UPDATE policy for that, and the
--    "submissions" bucket only had SELECT / INSERT / DELETE, so replacing the
--    file was rejected with a row-level security error. The owner may now
--    replace a file in their own folder; nothing else changes.
-- 2. The owner of a notification could change every column of it (title, link,
--    type). Only "is_read" may be changed from the client.
-- ============================================================================

create policy "polyhub_submissions_update"
  on storage.objects for update to authenticated
  using (
    bucket_id = 'submissions'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and (select public.is_active_user())
  )
  with check (
    bucket_id = 'submissions'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and (select public.is_active_user())
  );

create or replace function public.tg_user_notification_before_update()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if public.is_internal() then
    return new;
  end if;
  if new.user_id is distinct from old.user_id
     or new.type is distinct from old.type
     or new.title is distinct from old.title
     or new.body is distinct from old.body
     or new.link is distinct from old.link
     or new.created_at is distinct from old.created_at then
    raise exception 'forbidden_field_change';
  end if;
  return new;
end;
$$;

create trigger user_notifications_before_update
  before update on public.user_notifications
  for each row execute function public.tg_user_notification_before_update();
