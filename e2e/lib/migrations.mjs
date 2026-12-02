// The order the supabase_*.sql files are applied to a FRESH database.
//
// This mirrors the numbered list in README.md ("Database migrations"). It is
// kept as data, not parsed out of the README, so that a reworded heading can
// never silently change what the end-to-end database is built from.
// tests/e2eMigrationOrder.test.js fails when a supabase_*.sql file exists that
// is in neither list below, so a new migration cannot be forgotten here.

export const MIGRATION_ORDER = [
  "supabase_schema.sql",
  "supabase_overtime.sql",
  "supabase_phase5.sql",
  "supabase_rating.sql",
  "supabase_notifications.sql",
  "supabase_rls_policies.sql",
  "supabase_tier.sql",
  "supabase_push.sql",
  "supabase_rls_hardening.sql",
  "supabase_overtime_bands.sql",
  "supabase_team_onboarding.sql",
  "supabase_grant_hardening.sql",
  "supabase_audit_log.sql",
  "supabase_validation.sql",
  "supabase_monitoring.sql",
  "supabase_security_v2.sql",
  "supabase_onboarding_selfservice.sql",
  "supabase_roster_privacy.sql",
  "supabase_view_grants_hardening.sql",
  "supabase_overtime_guard_fix.sql",
  "supabase_expired_session_fix.sql",
];

// Present in the repository, deliberately NOT applied to the local database.
// Each entry says why, so the next reader does not "fix" the omission.
export const NOT_APPLIED_LOCALLY = {
  // Fails on a fresh database: it alters backup.employees_backup_20260808, a
  // snapshot table that exists only in production. The part that matters to
  // the app (moving the RLS helpers from `public` to the private `app` schema)
  // changes where the helpers live, not what any policy decides, so the local
  // database behaves the same with the helpers still in `public`.
  "supabase_private_helpers.sql":
    "needs a production-only backup table; cannot run on a fresh database",
  // Reference DDL for the Slack alert pipeline. It needs pg_net and secrets
  // that live only in the Supabase dashboard, and it would post to Slack.
  "supabase_slack_notify.sql":
    "Slack alert pipeline; needs dashboard secrets and would post externally",
};
