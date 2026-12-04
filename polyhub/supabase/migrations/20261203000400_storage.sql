-- ============================================================================
-- PolyHub 0004: storage buckets and access policies
--
-- submissions : PRIVATE. Pending uploads at <user_id>/<submission_id>.pdf.
--               Readable only by the uploader and administrators.
-- materials   : PUBLIC. Approved documents only; written only by administrators.
-- ============================================================================

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('submissions', 'submissions', false, 10485760, array['application/pdf']),
  ('materials', 'materials', true, 10485760, array['application/pdf'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- Pending uploads: the first path segment must be the uploader's user id.
create policy "polyhub_submissions_read"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'submissions'
    and ((storage.foldername(name))[1] = (select auth.uid())::text or (select public.is_admin()))
  );

create policy "polyhub_submissions_insert"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'submissions'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and (select public.is_active_user())
  );

create policy "polyhub_submissions_delete"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'submissions'
    and ((storage.foldername(name))[1] = (select auth.uid())::text or (select public.is_admin()))
  );

-- Approved documents: world-readable, administrator-writable.
create policy "polyhub_materials_read"
  on storage.objects for select to anon, authenticated
  using (bucket_id = 'materials');

create policy "polyhub_materials_insert"
  on storage.objects for insert to authenticated
  with check (bucket_id = 'materials' and (select public.is_admin()));

create policy "polyhub_materials_update"
  on storage.objects for update to authenticated
  using (bucket_id = 'materials' and (select public.is_admin()))
  with check (bucket_id = 'materials' and (select public.is_admin()));

create policy "polyhub_materials_delete"
  on storage.objects for delete to authenticated
  using (bucket_id = 'materials' and (select public.is_admin()));
