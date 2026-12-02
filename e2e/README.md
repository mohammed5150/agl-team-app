# End-to-end tests

The built production bundle, driven in a real browser, against a local
Supabase stack built from this repository's own migrations.

```bash
npm run e2e:db     # start local Supabase, apply migrations, seed test accounts
npm run e2e        # build dist/ and run the suite
npm run e2e:stop   # stop the local stack
```

Needs Docker. The first `e2e:db` downloads the Supabase images. Chromium is
the same one the smoke test uses (`npx playwright install chromium`).

These tests are **not** part of `npm run ci`. They run as a separate `e2e` job
in `.github/workflows/ci.yml`, on Linux only.

## Why this exists

`app.jsx` owns state, routing and the Supabase sync, and no unit test mounts
it. `scripts/smoke.mjs` proves the app comes up and deliberately stops there.
Nothing checked that a user could actually sign in, apply for leave, or have
it approved. This suite does, and on its first run it found two defects that
every other gate had passed (see "Known defects").

## It cannot touch production

The suite loads the unmodified production bundle, which has the production
Supabase URL compiled in. Nothing is rebuilt with a test URL. `fixtures.mjs`
intercepts every request the page makes:

| Request goes to | What happens |
|---|---|
| the production Supabase host | answered from `127.0.0.1:54321`; never sent |
| `127.0.0.1` / `localhost` | allowed |
| anything else (weather, etc.) | aborted |

The service worker is blocked, because requests made inside one bypass that
interception. Every helper that writes calls `assertLocal()` first and refuses
any host other than `127.0.0.1` or `localhost`.

## What the local database is

`e2e/db-setup.mjs` wipes the local database and applies the `supabase_*.sql`
files in the order given in `README.md`; the list lives in
`e2e/lib/migrations.mjs`. `tests/e2eMigrationOrder.test.js` fails if a
migration file exists that is in neither that list nor its documented
exclusions, or if the list and the README disagree.

Two files are not applied, with reasons recorded next to them:

- `supabase_private_helpers.sql` cannot run on a fresh database. It alters
  `backup.employees_backup_20260808`, which exists only in production.
- `supabase_slack_notify.sql` needs dashboard secrets and would post to Slack.

**The local database is therefore the repository's migrations, not a copy of
production.** Production has drifted from the repository in at least one
place: its update policies on `leave_requests` and `overtime_requests` are
named `lr_update_authorized` / `ot_update_authorized`, which no migration here
creates. A pass here means "works on a database built from this repository".

## Test accounts

Three invented people on `example.com`, one per role, created by
`e2e/lib/seed.mjs` through the same gates a real joiner passes (approved Team
Mail ID first, then the auth user, then the employee row). The password in
that file is for the throwaway local database only.

Every test starts with no leave requests, overtime requests or notifications.

## What is covered

| File | Covers |
|---|---|
| `auth.e2e.mjs` | sign-in per role, refusal of an unapproved address, wrong password, sign-out |
| `access.e2e.mjs` | sidebar per role (from `src/nav.js`), deep-link refusal, and the database boundary asked directly over the API |
| `leave.e2e.mjs` | apply, form validation, team-lead queue, approval stages, withdrawal |
| `overtime.e2e.mjs` | claim, form validation, manager read-only view, team-lead approval |

Not covered: first-time sign-up and onboarding, password reset (needs the
email service), profile editing, the manager's employee actions, documents,
training, announcements, push and Slack notifications, realtime updates.

## Known defects

Tests named `DEFECT n: …` describe the **correct** behaviour and are marked
`test.fail()`. They are reported as expected failures today. When a defect is
fixed its tests start passing, which Playwright reports as a failure; that is
the signal to delete the `test.fail` marker. Do not delete the tests.

**Defect 1. Approvals, rejections and withdrawals are not saved.**
`app.jsx` saves changed requests with `upsert` (`INSERT … ON CONFLICT DO
UPDATE`). Postgres checks the INSERT policy on an upsert before it looks for
a conflict, and `lr_insert_self` / `ot_insert_self` admit only the requester's
own row with `status = 'pending'`. A team lead's approval, a manager's
approval and an employee's withdrawal are all refused with `new row violates
row-level security policy`. The screen shows the new status until the page is
reloaded. Reproduced on the local database; production carries the same two
INSERT policies.

**Defect 2. Request IDs can collide.** `LR-005`, `OT-001`, … come from a
counter in the browser's `localStorage` (starting at 5 and 1), not from the
database. A browser that has not used the portal before issues the same ID
again. For the same employee the second request overwrites the first while it
is still pending; for a different employee the save is refused.

## Two things the test browser does differently

- **Realtime is not connected.** The websocket is held open and never
  answered, so the app's live refresh is not exercised.
- **Push is reported as unsupported.** With the service worker blocked,
  `navigator.serviceWorker.ready` never resolves, and the app's logout awaits
  it before signing out. Outside the tests this means logout would hang in any
  browser where the service worker fails to register.
