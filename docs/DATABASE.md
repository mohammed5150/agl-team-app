# Database

The Supabase (Postgres) schema: what exists, what guards it, and the rules for
changing it. The authoritative definitions are the `supabase_*.sql` migrations
at the repository root — **apply them in the numbered order in `README.md`**;
they are order-dependent and several are marked required-before-go-live
(notably 9, 12, 13, 16, 19, 20). Read a migration's header comment before
reordering anything. Step 19 must run last, after every view exists; step 18
requires the application to be deployed first.

**The database is the security boundary** — RLS policies plus
`SECURITY DEFINER` guard triggers, not the client. `src/authz.js` only decides
what the UI offers. See `docs/SECURITY.md` for the full model.

---

## 1. Tables

| Table | Purpose |
|---|---|
| `employees` | The roster: profile, documents (passport/EID/visa expiries), leave balances, roster JSON, rating, tier (T1–T4), grading (band/airport/supplier), `employment_status` (offboarding deactivates, never deletes), `profile_finalized` lock. Direct reads are self-or-staff only; everyone else uses `employee_directory`. |
| `leave_requests` | Leave with a **two-stage workflow**: team lead first, then manager. Status transitions are pinned per role by trigger; overlap and range guards apply. |
| `overtime_requests` | Overtime with a **team-lead-terminal workflow** — a manager never acts on one, so there are no `mgr_*` columns. Daily-total guard applies. |
| `announcements` | Team announcements (priority, pinned, target audience). |
| `notifications` | Per-user in-app notifications. Who a notification may be addressed to is scoped by policy; rows are immutable once written except the `read` flag. |
| `push_subscriptions` | Web-push endpoints per user (`endpoint` unique, `p256dh`/`auth` keys), written by `src/supabasePortal.js`. |
| `approved_team_logins` | The approved Team Mail ID allowlist. `guard_auth_user_approved` on `auth.users` makes sign-up impossible for an unapproved address — not skippable from any client. |
| `audit_log` | Append-only trail of who changed or approved what. Written **only** by `SECURITY DEFINER` triggers (`record_audit`), readable only by managers. |
| `client_errors` | Front-end error reports (insert-only for users, manager-readable), stamped server-side by `stamp_client_error`. |
| `profile_unlock_audit` | Records manager unlocks of finalized profiles (`record_profile_unlock`). |
| `app.slack_notify_config` | Server-side Slack notification config, outside the PostgREST-exposed schema. |

## 2. Views

| View | Purpose |
|---|---|
| `employee_directory` | Column-limited colleague list (id, name, role, section, designation, employment status) that keeps the directory working after `employees` was narrowed to self-or-staff. A table, not a view: `supabase_advisor_remediation.sql` replaced the original `SECURITY DEFINER` view with a table that has its own RLS policy and is kept in step with `employees` by the `sync_employee_directory` trigger. Signed-in users may read it; nobody may write it directly. |
| `audit_approvals` | Manager view over approval events in `audit_log`. |
| `audit_privileged_changes` | Manager view over role/tier/grading changes. |
| `client_error_summary` | Aggregated front-end error reporting for `docs/MONITORING.md`. |

## 3. Functions

**Helpers used inside policies** — `current_emp_id()`, `current_emp_role()`,
`is_staff()`, `is_manager()`, `is_active_employee()` (plus `app.`-schema
copies). `src/authz.js` mirrors `is_staff()` client-side; keep them in step.

**Guard triggers (`SECURITY DEFINER`)** — the enforcement layer:
`guard_auth_user_approved`, `guard_employee_email_approved` (Team Mail ID
gate), `guard_employee_privileges` and `employees_protect_tier*` (no role/tier
self-escalation), `guard_employee_grading` (band/airport/supplier are
manager-only), `guard_employee_profile_lock` (finalized profiles),
`guard_employee_delete` / `guard_employment_status` (offboarding deactivates),
`guard_leave_overlap`, `guard_overtime_daily_total`,
`guard_request_immutable` (table-aware since
`supabase_overtime_guard_fix.sql` — the leave version attached to
`overtime_requests` broke every overtime approval),
`guard_notification_immutable`, and `record_audit`.

**RPCs called from the client** — `is_approved_team_login`,
`approve_team_login`, `set_employment_status` (see `docs/API.md` §4).
`list_team_logins`, `revoke_team_login` and `record_profile_unlock` exist
server-side for the same manager flows but have no client call site today.
`supabase_grant_hardening.sql` revoked the default PUBLIC EXECUTE on the
guard functions — a new function needs its grants stated explicitly.

**Maintenance** — `prune_audit_log`, `prune_client_errors`.

## 4. Roles

`employee` < `teamlead` < `manager`, ranked so "at least a team lead" is
expressible without enumerating roles. Managers get full read/write, tier
edits and invites; team leads see all employees and take the first leave
approval stage (and the only overtime stage); employees see their own rows.

## 5. Conventions for changes

- **snake_case in SQL, camelCase in JS**; the only translation point is the
  `*ToDb`/`*FromDb` mappers in `src/supabasePortal.js`. A new column means a
  migration **and** a mapper change.
- New migrations are additive files at the repo root, appended to the README's
  ordered list, with a header comment stating what they do and any ordering
  requirement.
- Every new table gets RLS enabled and policies written for `authenticated`
  (not `public` — an expired session falls back to the anon key and matches
  `public` policies; that bug is what `supabase_expired_session_fix.sql`
  fixed). Anything a user must not be able to forge goes in a
  `SECURITY DEFINER` trigger, not the client.
- When a change touches permissions, update `src/authz.js` in the same commit
  and name the backing policy/trigger in its comment.
- Some settings cannot be set by migration at all (password minimum length,
  leaked-password protection, redirect URLs) — `docs/SECURITY.md` §6 is the
  list, and `npm run preflight` reports them every run.

## 6. Backup and restore

The nightly backup workflow and the restore runbook are documented in
`docs/BACKUP_RESTORE.md`; the backup uses the service-role key held only in
GitHub secrets — it must never appear in the client bundle.

## Checking for drift

The live database and these migration files can drift apart: a change made in
the Supabase dashboard takes effect immediately and leaves no file behind. That
happened three times before it was noticed (steps 22 and 24 in the README list,
and a set of grant revokes), and for months the repository described a database
that no longer existed.

**Production is the reference.** It is the system people use. When the two
disagree, the migration files are corrected to describe production, unless
production is found to be wrong, in which case it is fixed by a new migration
applied through the normal route.

To compare them:

1. `npm run e2e:db` builds a database from the migration files.
2. Run `scripts/schema-fingerprint.sql` against it and against production. It
   reads catalog tables only.
3. Compare the two outputs.

A fresh build was last compared with production on 2026-12-02. Three
differences remain, each understood:

| Difference | Why it is left |
|---|---|
| The Slack alert pipeline (`app.slack_notify_config`, `app.notify_slack`, `public.get_slack_notify_config`, four `slack_*` triggers) exists only in production | `supabase_slack_notify.sql` needs dashboard secrets and posts to Slack; it is not applied to a test database |
| `backup.employees_backup_20260808` exists only in production | A one-off snapshot of real roster data taken before an import. It is not something a fresh database should contain |
| Five functions have identical logic but different md5: `guard_auth_user_approved`, `guard_employee_email_approved`, `guard_leave_overlap`, `guard_overtime_daily_total`, `prune_audit_log` | Production holds them without their comments. The statements were compared line by line and are the same |

**Rule for new changes:** write the migration file first, apply that file, and
commit it in the same change. If something must be changed in the dashboard in
an emergency, copy the statement into a migration file the same day. Supabase
records every dashboard migration in `supabase_migrations.schema_migrations`,
with its SQL, which is how steps 22 and 24 were recovered.

`studio_pages` (step 24) is in production and in the migrations but is read by
no code in this repository. Whether it is still wanted is an open question.
