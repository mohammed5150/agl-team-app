-- ===============================================================
-- 22. Security advisor remediation
--     (apply AFTER supabase_expired_session_fix.sql and BEFORE
--      supabase_private_helpers.sql)
--
--   a) employee_directory stops being a SECURITY DEFINER view and
--      becomes an ordinary table with its own RLS policy, kept in
--      step with employees by a trigger. The view worked, but a
--      definer view answers every caller with its owner's rights,
--      which is exactly what the Supabase advisor flags; a table
--      with a policy says the same thing in a form RLS enforces.
--   b) guard_employee_delete loses its leftover EXECUTE grants.
--   c) The separate UPDATE policies on employees, leave_requests
--      and overtime_requests are merged into one per table. Several
--      permissive policies for one command are OR-ed together by
--      Postgres anyway, so the rule is unchanged; one policy is
--      simply evaluated once instead of two or three times per row.
--
-- THIS FILE IS A RECORD OF WHAT PRODUCTION ALREADY HAS. It was
-- applied there on 2026-08-13 as the migrations
--   security_advisor_remediation   (20260813224106)
--   security_advisor_followup      (20260813230953)
-- straight from the dashboard, and was never saved here. The
-- repository therefore described a database that no longer
-- existed. The statements below are taken verbatim from
-- supabase_migrations.schema_migrations; only this header and the
-- section comments were added.
--
-- Idempotent: safe to re-run. On production it changes nothing.
-- ===============================================================

-- ---------------------------------------------------------------
-- a. employee_directory: definer view -> RLS-protected table
-- ---------------------------------------------------------------
-- Replace the SECURITY DEFINER directory view with an RLS-protected projection.
drop view if exists public.employee_directory;

create table if not exists public.employee_directory (
  id text primary key references public.employees(id) on delete cascade,
  name text,
  role text,
  section text,
  designation text,
  employment_status text
);

comment on table public.employee_directory is
  'Read-only colleague directory synchronized from employees. Contains no contact, identity, document, pay-band or rating data.';

insert into public.employee_directory (id,name,role,section,designation,employment_status)
select id,name,role,section,designation,employment_status from public.employees
on conflict (id) do update set
  name=excluded.name,
  role=excluded.role,
  section=excluded.section,
  designation=excluded.designation,
  employment_status=excluded.employment_status;

create or replace function public.sync_employee_directory()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    delete from public.employee_directory where id = old.id;
    return old;
  end if;
  insert into public.employee_directory (id,name,role,section,designation,employment_status)
  values (new.id,new.name,new.role,new.section,new.designation,new.employment_status)
  on conflict (id) do update set
    name=excluded.name,
    role=excluded.role,
    section=excluded.section,
    designation=excluded.designation,
    employment_status=excluded.employment_status;
  return new;
end;
$$;

revoke all on function public.sync_employee_directory() from public, anon, authenticated;
drop trigger if exists trg_sync_employee_directory on public.employees;
create trigger trg_sync_employee_directory
  after insert or update or delete on public.employees
  for each row execute function public.sync_employee_directory();

alter table public.employee_directory enable row level security;
drop policy if exists employee_directory_select_authenticated on public.employee_directory;
create policy employee_directory_select_authenticated on public.employee_directory
  for select to authenticated using (public.current_emp_id() is not null);
revoke all privileges on public.employee_directory from public, anon, authenticated;
grant select on public.employee_directory to authenticated;

-- ---------------------------------------------------------------
-- b. Leftover EXECUTE grant
-- ---------------------------------------------------------------
revoke execute on function public.guard_employee_delete() from public, anon, authenticated;

-- ---------------------------------------------------------------
-- c. One UPDATE policy per table
-- ---------------------------------------------------------------
drop policy if exists emp_update_self on public.employees;
drop policy if exists emp_update_staff on public.employees;
drop policy if exists emp_update_self_or_staff on public.employees;
create policy emp_update_self_or_staff on public.employees
  for update to authenticated
  using (id=public.current_emp_id() or public.is_staff())
  with check (id=public.current_emp_id() or public.is_staff());

drop policy if exists lr_update_mgr on public.leave_requests;
drop policy if exists lr_update_self_pending on public.leave_requests;
drop policy if exists lr_update_tl on public.leave_requests;
drop policy if exists lr_update_authorized on public.leave_requests;
create policy lr_update_authorized on public.leave_requests
  for update to authenticated
  using (
    (public.is_manager() and status in ('tl_approved','approved','rejected'))
    or (emp_id=public.current_emp_id() and status='pending')
    or (public.current_emp_role()='teamlead' and status='pending')
  )
  with check (
    (public.is_manager() and status in ('approved','rejected'))
    or (emp_id=public.current_emp_id() and status in ('pending','withdrawn'))
    or (public.current_emp_role()='teamlead' and status in ('tl_approved','rejected'))
  );

drop policy if exists ot_update_self_pending on public.overtime_requests;
drop policy if exists ot_update_tl on public.overtime_requests;
drop policy if exists ot_update_authorized on public.overtime_requests;
create policy ot_update_authorized on public.overtime_requests
  for update to authenticated
  using (
    (emp_id=public.current_emp_id() and status='pending')
    or (public.current_emp_role()='teamlead' and status='pending')
  )
  with check (
    (emp_id=public.current_emp_id() and status in ('pending','withdrawn'))
    or (public.current_emp_role()='teamlead' and status in ('approved','rejected'))
  );

-- ---------------------------------------------------------------
-- Follow-up (20260813230953): the directory row follows an id
-- change as well as a delete.
-- ---------------------------------------------------------------
alter table public.employee_directory
  drop constraint if exists employee_directory_id_fkey;

alter table public.employee_directory
  add constraint employee_directory_id_fkey
  foreign key (id) references public.employees(id)
  on update cascade on delete cascade;
