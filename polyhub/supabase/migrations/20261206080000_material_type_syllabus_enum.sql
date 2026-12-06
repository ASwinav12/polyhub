-- ============================================================================
-- PolyHub 0017: official syllabus & lab-manual material types
--
-- Kept in its own migration (applied before 20261206080100) because PostgreSQL
-- forbids using a newly added enum label inside the same transaction that
-- added it. 20261206080100 references 'syllabus' and 'lab_manual' in RPCs.
-- ============================================================================

alter type public.material_type add value if not exists 'syllabus';
alter type public.material_type add value if not exists 'lab_manual';
