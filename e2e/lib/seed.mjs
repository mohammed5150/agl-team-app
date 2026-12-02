// Test accounts and the reset that puts the local database back to a known
// state before every run.
//
// Three invented people, one per role, on the reserved example.com domain.
// They are created through the same gates a real joiner passes: the address
// goes on approved_team_logins first, because the trigger on auth.users
// refuses an account for any address that is not there.

import { requireStack, assertLocal, sql } from "./stack.mjs";

// Local-only. This password exists on a throwaway database on 127.0.0.1 and
// nowhere else; it is not a secret.
export const PASSWORD = "E2e-local-only-7Qx!";

export const USERS = {
  employee: {
    id: "E2E-EMP", email: "e2e.employee@example.com", name: "Eve Employee",
    role: "employee", section: "AGL", designation: "Technician",
  },
  teamlead: {
    id: "E2E-TL", email: "e2e.teamlead@example.com", name: "Tom Teamlead",
    role: "teamlead", section: "AGL", designation: "Team Leader",
  },
  manager: {
    id: "E2E-MGR", email: "e2e.manager@example.com", name: "Mia Manager",
    role: "manager", section: "AGL", designation: "Manager",
  },
};

const q = s => "'" + String(s).replace(/'/g, "''") + "'";

async function ensureAuthUser(stack, email) {
  const headers = {
    apikey: stack.serviceKey,
    Authorization: `Bearer ${stack.serviceKey}`,
    "Content-Type": "application/json",
  };
  const res = await fetch(`${stack.apiUrl}/auth/v1/admin/users`, {
    method: "POST",
    headers,
    body: JSON.stringify({ email, password: PASSWORD, email_confirm: true }),
  });
  if (res.ok) return;
  const body = await res.text();
  // Already there from a previous run: reset the password so a test that
  // changed it cannot poison the next run.
  if (res.status === 422 || /already/i.test(body)) {
    const id = sql(`select id from auth.users where lower(email) = lower(${q(email)});`).trim();
    const up = await fetch(`${stack.apiUrl}/auth/v1/admin/users/${id}`, {
      method: "PUT", headers, body: JSON.stringify({ password: PASSWORD }),
    });
    if (up.ok) return;
    throw new Error(`[e2e] could not reset password for ${email}: ${up.status} ${await up.text()}`);
  }
  throw new Error(`[e2e] could not create auth user ${email}: ${res.status} ${body}`);
}

const CLEAR_REQUESTS =
  "truncate public.leave_requests, public.overtime_requests, public.notifications, public.client_errors;";

/** Remove every request, notification and error report. Run before each test. */
export function clearRequests() {
  assertLocal(requireStack().apiUrl);
  sql(CLEAR_REQUESTS, { label: "clear requests" });
}

/**
 * Insert a request row directly, as the database owner, so a spec can start
 * from "a request is waiting for the team lead" without replaying the steps
 * that got it there. `table` is leave_requests or overtime_requests.
 */
export function insertRequest(table, row) {
  assertLocal(requireStack().apiUrl);
  const cols = Object.keys(row);
  sql(
    `insert into public.${table} (${cols.join(", ")}) values (${cols.map(c => q(row[c])).join(", ")});`,
    { label: `insert into ${table}` }
  );
}

/**
 * Put the database into the state every spec assumes: the three accounts
 * exist with finished profiles, and there are no requests or notifications.
 */
export async function seed() {
  const stack = requireStack();
  assertLocal(stack.apiUrl);
  const people = Object.values(USERS);

  sql(
    people.map(u =>
      `insert into public.approved_team_logins (email, label) values (${q(u.email)}, 'e2e') ` +
      "on conflict do nothing;"
    ).join("\n"),
    { label: "approve test addresses" }
  );

  for (const u of people) await ensureAuthUser(stack, u.email);

  sql(
    [
      // Requests and notifications are what the specs create; clear them so a
      // re-run starts from the same place (the overlap guard would otherwise
      // refuse the second run's leave request).
      CLEAR_REQUESTS,
      ...people.map(u =>
        "insert into public.employees " +
        "(id, email, name, role, section, designation, initial_password, profile_finalized, " +
        " annual_leave, used_annual, sick_leave, used_sick, employment_status) values " +
        `(${q(u.id)}, ${q(u.email)}, ${q(u.name)}, ${q(u.role)}, ${q(u.section)}, ${q(u.designation)}, ` +
        "false, true, 30, 0, 15, 0, 'active') " +
        "on conflict (id) do update set " +
        "email = excluded.email, name = excluded.name, role = excluded.role, " +
        "initial_password = false, profile_finalized = true, " +
        "used_annual = 0, used_sick = 0, employment_status = 'active';"
      ),
    ].join("\n"),
    { label: "seed test employees" }
  );
}
