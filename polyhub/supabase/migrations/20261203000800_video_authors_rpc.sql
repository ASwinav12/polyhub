-- ============================================================================
-- PolyHub 0008: public display names for video submitters
--
-- Anonymous visitors cannot read public.profiles, so embedding profiles in a
-- video query made every public video query fail. This SECURITY DEFINER
-- function returns only the display name, and only for videos the caller is
-- allowed to see.
-- ============================================================================

create or replace function public.get_video_authors(p_ids uuid[])
returns table (video_id uuid, display_name text)
language sql stable security definer set search_path = ''
as $$
  select v.id, p.display_name
    from public.educational_videos v
    join public.profiles p on p.id = v.submitted_by
   where v.id = any(coalesce(p_ids, '{}'::uuid[]))
     and (v.status = 'approved' or v.submitted_by = auth.uid() or public.is_admin());
$$;

revoke all on function public.get_video_authors(uuid[]) from public;
grant execute on function public.get_video_authors(uuid[]) to anon, authenticated;
