-- ============================================================================
-- PolyHub 0009
--
-- 1. Deleting an auth user failed whenever the account had rows that are
--    touched by foreign-key cascades (account deletion requests, accepted
--    answers, ...): the guard triggers on those tables only allow the cascade
--    when the internal flag is set. The BEFORE DELETE trigger on auth.users now
--    sets the flag for the rest of the transaction.
-- 2. Video submitter names are only returned to signed-in callers, matching the
--    profiles policy ("visible to signed-in users only").
-- ============================================================================

create or replace function public.handle_user_delete()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  -- Cascades run inside this statement. Their guard triggers (account deletion
  -- requests, accepted answers, ...) must not reject the cleanup.
  perform set_config('polyhub.internal', 'on', true);

  update public.study_materials set contributor_name = null where contributor_id = old.id;
  update public.previous_year_papers set contributor_name = null where contributor_id = old.id;
  update public.important_questions set contributor_name = null where contributor_id = old.id;
  insert into public.moderation_logs (actor_id, action, target_type, target_id)
  values (null, 'auth_user_deleted', 'user', old.id);
  return old;
end;
$$;

create or replace function public.get_video_authors(p_ids uuid[])
returns table (video_id uuid, display_name text)
language sql stable security definer set search_path = ''
as $$
  select v.id, p.display_name
    from public.educational_videos v
    join public.profiles p on p.id = v.submitted_by
   where v.id = any(coalesce(p_ids, '{}'::uuid[]))
     and auth.uid() is not null
     and (v.status = 'approved' or v.submitted_by = auth.uid() or public.is_admin());
$$;

revoke all on function public.get_video_authors(uuid[]) from public;
grant execute on function public.get_video_authors(uuid[]) to anon, authenticated;
