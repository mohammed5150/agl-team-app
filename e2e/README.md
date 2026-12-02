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
it approved. This suite does, and on its first run it found eight defects that
every other gate had passed (see "Defects this suite found").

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

One file is not applied, with the reason recorded next to it:

- `supabase_slack_notify.sql` needs dashboard secrets and would post to Slack.

**The local database matches production**, apart from three understood
differences listed in `docs/DATABASE.md` under "Checking for drift": the Slack
pipeline, a production-only backup table, and five functions whose comments
differ. That was not true when this suite was first written; production had
three migrations the repository did not.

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
| `leave.e2e.mjs` | apply, form validation, team-lead queue, each approval stage, withdrawal, two-device IDs, the whole chain with notification, error report for a refused save |
| `overtime.e2e.mjs` | claim, form validation, manager read-only view, team-lead approval |
| `announcements.e2e.mjs` | post and notify, delete (stored, and survives a reload), who is offered delete, a refused delete, notification read-state |
| `mobile.e2e.mjs` | phone-width layout: page fits, drawer menu, manager pages, sign-out |
| `keyboard.e2e.mjs` | sidebar from the keyboard, named menu and notification buttons |

Not covered: first-time sign-up and onboarding, password reset (needs the
email service), profile editing, the manager's employee actions, documents,
training, announcements, push and Slack notifications, realtime updates.

## Defects this suite found

All eight were present when the suite was first run and passed every other
gate. Each now has a test that fails if it comes back.

**Approvals, rejections and withdrawals were not saved.** `app.jsx` saved
changed requests with `upsert` (`INSERT … ON CONFLICT DO UPDATE`). Postgres
checks the INSERT policy on an upsert before it looks for a conflict, and
`lr_insert_self` / `ot_insert_self` admit only the requester's own row with
`status = 'pending'`, so every such change was refused. The screen showed the
new status until the page was reloaded. Fixed by `saveRows` in
`src/supabasePortal.js`, which inserts new rows and updates changed ones; the
policies were correct and are unchanged.

**Request IDs collided.** `LR-005`, `OT-001`, … came from a counter in the
browser's `localStorage`, so a browser new to the portal reissued an ID
already in use. Fixed by `newRecordId` in `src/helpers.js`.

**The sidebar printed icon names** (`grid`, `users`, …) as text instead of
drawing the icons.

**Notifications could not be saved on a fresh database.** `supabase_schema.sql`
creates `notifications.id` as `bigserial`; `supabase_notifications.sql` meant
to make it `text` but used `create table if not exists`, which does nothing
to a table that already exists. The app's `NF-…` ids were refused. Production
had been converted by hand, so only a database built from the migrations
showed it. The migration now converts the column in place.

**A refused save left no usable record.** The banner text was reported to
`client_errors`, but only the banner text: not which table, and not whether
the database refused the write or the connection dropped. `failSync` in
`app.jsx` now files the table and the database's own code and message.

**Deleting an announcement never reached the database.** The app compared its
in-memory list with the last saved copy and pushed the difference, and a row
that is no longer in the list is not a difference that mechanism could send.
The announcement left the screen and came back on the next load. Announcements
are now written when the user acts, and removed from the screen only after the
database confirms.

**Team leads were offered a delete button the database refuses.** Posting and
deleting an announcement are separate permissions (`ann_insert_staff`,
`ann_delete_mgr`) and the page used one flag for both.

**Logout could hang.** It awaited `navigator.serviceWorker.ready`, which never
settles when no service worker registers. Fixed by `serviceWorkerReady`, which
gives up after two seconds.

## Two things the test browser does differently

- **Realtime is not connected.** The websocket is held open and never
  answered, so the app's live refresh is not exercised.
- **The service worker never registers**, so push is not exercised and each
  sign-out waits the full two seconds described above.
