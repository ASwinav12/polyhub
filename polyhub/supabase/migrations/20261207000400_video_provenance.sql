-- ============================================================================
-- PolyHub 0023: video/playlist provenance and revision-aware metadata
--
-- UNAPPLIED implementation migration. No video is downloaded or re-hosted.
-- Existing video/playlist rows and RLS policies are preserved; new metadata is
-- nullable until a verified source supplies it.
-- ============================================================================

alter table public.educational_videos
  add column if not exists revision text references public.revision_schemes(code),
  add column if not exists channel_id text,
  add column if not exists channel_name text,
  add column if not exists source_url text,
  add column if not exists language text,
  add column if not exists chapter text,
  add column if not exists content_origin public.content_origin,
  add column if not exists is_official boolean,
  add column if not exists discovered_at timestamptz,
  add column if not exists source_snapshot jsonb not null default '{}'::jsonb,
  add column if not exists verification_status public.verification_status;

alter table public.video_playlists
  add column if not exists revision text references public.revision_schemes(code),
  add column if not exists channel_id text,
  add column if not exists channel_name text,
  add column if not exists source_url text,
  add column if not exists language text,
  add column if not exists content_origin public.content_origin,
  add column if not exists is_official boolean,
  add column if not exists discovered_at timestamptz,
  add column if not exists source_snapshot jsonb not null default '{}'::jsonb,
  add column if not exists verification_status public.verification_status;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'educational_videos_channel_id_len') then
    alter table public.educational_videos add constraint educational_videos_channel_id_len
      check (channel_id is null or channel_id ~ '^[A-Za-z0-9_-]{10,80}$');
  end if;
  if not exists (select 1 from pg_constraint where conname = 'educational_videos_source_url_youtube') then
    alter table public.educational_videos add constraint educational_videos_source_url_youtube
      check (source_url is null or source_url ~ '^https://(www\.)?(youtube\.com|youtu\.be)/');
  end if;
  if not exists (select 1 from pg_constraint where conname = 'video_playlists_source_url_youtube') then
    alter table public.video_playlists add constraint video_playlists_source_url_youtube
      check (source_url is null or source_url ~ '^https://(www\.)?youtube\.com/');
  end if;
  if not exists (select 1 from pg_constraint where conname = 'educational_videos_origin_consistency') then
    alter table public.educational_videos add constraint educational_videos_origin_consistency
      check (content_origin is distinct from 'ai_generated');
  end if;
end;
$$;

create index if not exists videos_revision_subject_idx on public.educational_videos(revision, subject_id, status);
create index if not exists videos_channel_idx on public.educational_videos(channel_id, status);
create index if not exists playlists_revision_subject_idx on public.video_playlists(revision, subject_id, is_public);
