-- ===============================================================
-- 25. EXECUTE grants: bring a fresh database to production's state
--     (apply LAST, after supabase_studio_pages.sql)
--
-- After every file above has run on a new Supabase project, eight
-- functions are still executable by roles that cannot execute them
-- in production:
--
--   RLS helpers (now in the private `app` schema)
--     app.current_emp_id()      app.current_emp_role()
--     app.is_manager()          app.is_staff()
--       fresh database: anon, authenticated     production: authenticated
--
--   Trigger functions
--     public.employees_protect_tier()
--     public.employees_protect_tier_insert()
--       fresh database: PUBLIC, anon, authenticated   production: none
--     public.guard_employee_privileges()
--     public.guard_request_immutable()
--       fresh database: PUBLIC                        production: none
--
-- Why the gap exists: a new Supabase project grants EXECUTE on
-- every new function in `public` to anon and authenticated by
-- default, and Postgres grants it to PUBLIC. The earlier files
-- revoke from the named roles in some places and from PUBLIC in
-- others, never from both for these eight. Production reached its
-- tighter state through revokes made in the dashboard that were
-- not all written down.
--
-- None of this is reachable as a data leak on its own: a trigger
-- function refuses to run outside a trigger, and the helpers only
-- answer about the caller. It is aligned because "anonymous
-- callers can execute nothing but the login gate" should be true
-- of any database built from these files, not only of the one that
-- was tidied by hand.
--
-- UNLIKE steps 22 and 24, these statements are NOT copied from
-- production's migration history. They were written to reproduce
-- the grants read from production on 2026-12-02.
--
-- Idempotent. On production every statement is a no-op.
-- ===============================================================

revoke execute on function app.current_emp_id()   from public, anon;
revoke execute on function app.current_emp_role() from public, anon;
revoke execute on function app.is_manager()       from public, anon;
revoke execute on function app.is_staff()         from public, anon;

revoke execute on function public.employees_protect_tier()        from public, anon, authenticated;
revoke execute on function public.employees_protect_tier_insert() from public, anon, authenticated;
revoke execute on function public.guard_employee_privileges()     from public, anon, authenticated;
revoke execute on function public.guard_request_immutable()       from public, anon, authenticated;
