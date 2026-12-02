-- ===============================================================
-- 24. studio_pages
--     (apply AFTER supabase_private_helpers.sql: the policies call
--      the helpers in the private `app` schema that file creates)
--
-- A table of staff-authored pages made of content blocks. Everyone
-- signed in may read; team leads and managers may write; only a
-- manager may delete.
--
-- THIS FILE IS A RECORD OF WHAT PRODUCTION ALREADY HAS. It was
-- applied there on 2026-11-08 as the migration
--   add_studio_pages   (20261108085222)
-- and was never saved here. Nothing in this repository reads or
-- writes the table: no component, no src/ module and no test
-- mentions it. It is recorded so that a database built from these
-- files matches production; whether the table is still wanted is
-- a separate question (see docs/DATABASE.md).
--
-- The statements are verbatim from
-- supabase_migrations.schema_migrations, except that the last one
-- is wrapped so the file can be re-run: a second
-- `alter publication ... add table` raises duplicate_object.
-- ===============================================================

create table if not exists studio_pages (
  id           text primary key,
  title        text not null,
  blocks       jsonb not null default '[]'::jsonb,
  pinned       boolean default false,
  author_id    text,
  author_name  text,
  created_at   timestamptz default now(),
  updated_at   timestamptz default now()
);

alter table studio_pages enable row level security;

drop policy if exists stu_select_all   on studio_pages;
drop policy if exists stu_insert_staff on studio_pages;
drop policy if exists stu_update_staff on studio_pages;
drop policy if exists stu_delete_mgr   on studio_pages;

create policy stu_select_all
  on studio_pages for select
  to authenticated
  using (app.current_emp_id() is not null);

create policy stu_insert_staff
  on studio_pages for insert
  to authenticated
  with check (app.is_staff());

create policy stu_update_staff
  on studio_pages for update
  to authenticated
  using (app.is_staff())
  with check (app.is_staff());

create policy stu_delete_mgr
  on studio_pages for delete
  to authenticated
  using (app.is_manager());

do $$ begin
  alter publication supabase_realtime add table studio_pages;
exception when duplicate_object then null;
end $$;
