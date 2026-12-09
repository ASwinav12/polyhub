-- ============================================================================
-- PolyHub 0022: reviewable catalog proposals (never auto-activating)
--
-- UNAPPLIED implementation migration. Missing departments/subjects are recorded
-- as proposals with official evidence. Approval is a separate audited admin
-- action; this migration never inserts into branches/subjects or changes the
-- active catalog. Revision 2022 KGCE is explicitly rejected.
-- ============================================================================

create table if not exists public.catalog_proposals (
  id uuid primary key default gen_random_uuid(),
  proposal_type text not null check (proposal_type in ('branch', 'subject')),
  course_id uuid not null references public.courses(id) on delete restrict,
  branch_id uuid references public.branches(id) on delete set null,
  proposed_branch_code text check (proposed_branch_code is null or proposed_branch_code ~ '^[A-Z0-9-]{2,12}$'),
  proposed_branch_name text check (proposed_branch_name is null or char_length(proposed_branch_name) between 2 and 160),
  semester_id uuid references public.semesters(id) on delete set null,
  proposed_semester_number smallint check (proposed_semester_number is null or proposed_semester_number between 1 and 12),
  revision text not null references public.revision_schemes(code),
  subject_code text check (subject_code is null or char_length(subject_code) between 2 and 16),
  subject_name text check (subject_name is null or char_length(subject_name) between 2 and 240),
  applicable_branch_codes text[] not null default '{}',
  source_url text not null check (source_url ~ '^https://'),
  evidence jsonb not null default '{}'::jsonb,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  proposed_by uuid references public.profiles(id) on delete set null,
  reviewed_by uuid references public.profiles(id) on delete set null,
  review_note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint catalog_proposals_not_kgce check (revision <> '2022'),
  constraint catalog_proposals_branch_fields check (
    proposal_type <> 'branch' or (
      proposed_branch_code is not null and proposed_branch_name is not null
      and subject_code is null and subject_name is null
    )
  ),
  constraint catalog_proposals_subject_fields check (
    proposal_type <> 'subject' or (
      subject_code is not null and subject_name is not null
      and (semester_id is not null or proposed_semester_number is not null)
    )
  )
);

create index if not exists catalog_proposals_status_idx on public.catalog_proposals(status, created_at desc);
create index if not exists catalog_proposals_catalog_idx on public.catalog_proposals(course_id, revision, proposal_type);

alter table public.catalog_proposals enable row level security;
revoke all on public.catalog_proposals from public, anon, authenticated;
grant select, insert, update on public.catalog_proposals to authenticated;

drop policy if exists catalog_proposals_admin_read on public.catalog_proposals;
create policy catalog_proposals_admin_read on public.catalog_proposals
  for select to authenticated using ((select public.is_admin()));
drop policy if exists catalog_proposals_admin_insert on public.catalog_proposals;
create policy catalog_proposals_admin_insert on public.catalog_proposals
  for insert to authenticated with check ((select public.is_admin()));
drop policy if exists catalog_proposals_admin_update on public.catalog_proposals;
create policy catalog_proposals_admin_update on public.catalog_proposals
  for update to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));

create or replace function public.tg_catalog_proposal_audit()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_admin() then raise exception 'forbidden'; end if;
  if new.status = 'approved' and coalesce(old.status, '') <> 'approved' then
    new.reviewed_by := auth.uid();
    insert into public.moderation_logs (actor_id, action, target_type, target_id, details)
    values (auth.uid(), 'catalog_proposal_approved', 'catalog_proposal', new.id,
      jsonb_build_object('proposal_type', new.proposal_type, 'revision', new.revision, 'source_url', new.source_url));
  elsif new.status = 'rejected' and coalesce(old.status, '') <> 'rejected' then
    new.reviewed_by := auth.uid();
    insert into public.moderation_logs (actor_id, action, target_type, target_id, details)
    values (auth.uid(), 'catalog_proposal_rejected', 'catalog_proposal', new.id,
      jsonb_build_object('proposal_type', new.proposal_type, 'revision', new.revision, 'reason', new.review_note));
  end if;
  new.updated_at := now();
  return new;
end;
$$;

revoke all on function public.tg_catalog_proposal_audit() from public, anon, authenticated;
drop trigger if exists catalog_proposals_audit on public.catalog_proposals;
create trigger catalog_proposals_audit before insert or update on public.catalog_proposals
  for each row execute function public.tg_catalog_proposal_audit();
