-- ============================================================================
-- PolyHub 0011: trigger functions are never called by clients
--
-- Trigger functions cannot be invoked directly (PostgreSQL rejects a call to
-- a function that returns trigger), but the ones added after 0005 still had
-- the default PUBLIC EXECUTE privilege. Revoke it so every trigger function
-- is treated the same.
-- ============================================================================

do $$
declare
  r record;
begin
  for r in
    select p.oid::regprocedure as fn
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and p.prorettype = 'trigger'::regtype
  loop
    execute format('revoke all on function %s from public, anon, authenticated', r.fn);
  end loop;
end;
$$;
