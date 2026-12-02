-- Notifications table (text id — matches client upserts and leave/approval flows).
-- Row Level Security: apply supabase_rls_policies.sql which installs:
--   nf_select_own, nf_update_own, nf_insert_authenticated, nf_delete_own
-- using public.current_emp_id() from the JWT email ↔ employees mapping.
--
-- Do NOT use a blanket `auth_all ... using (true)` policy on this table in production.

-- supabase_schema.sql (step 1) creates this table with `id bigserial`. The
-- `create table if not exists` below then does nothing, so a database built
-- from the migrations in README order kept a numeric id, and every
-- notification the app writes ("NF-<time>-<random>") was refused with
--   invalid input syntax for type bigint
-- Production was converted by hand and already has a text id, which is why
-- this was only visible on a fresh database. Convert in place when needed;
-- on a table whose id is already text this block changes nothing.
do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'notifications'
      and column_name = 'id' and data_type <> 'text'
  ) then
    alter table public.notifications alter column id drop default;
    alter table public.notifications alter column id type text using id::text;
    drop sequence if exists public.notifications_id_seq;
  end if;
end $$;

create table if not exists notifications (
  id      text primary key,
  to_user text,
  type    text,
  message text,
  read    boolean default false,
  date    timestamptz default now()
);

alter table notifications enable row level security;

drop policy if exists auth_all on notifications;
drop policy if exists portal_all on notifications;
do $$ begin
  alter publication supabase_realtime add table notifications;
exception when duplicate_object then null;
end $$;

-- After this file, run: supabase_rls_policies.sql (defines nf_* policies).
