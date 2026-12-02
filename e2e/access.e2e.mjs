// Who can reach what.
//
// Two layers, tested separately on purpose (see CLAUDE.md, "The security model
// has two layers"). The sidebar is what the UI OFFERS and comes from
// src/nav.js. The database is the BOUNDARY: the second half of this file skips
// the UI altogether and asks the API directly, as a user who has defeated the
// client would.

import { test, expect, signIn, USERS, PASSWORD } from "./fixtures.mjs";
import { navItemsForRole } from "./lib/app-source.mjs";
import { requireStack, sql } from "./lib/stack.mjs";

for (const role of Object.keys(USERS)) {
  test(`${role} is offered exactly the pages for that role`, async ({ page }) => {
    await signIn(page, role);
    const nav = page.getByRole("navigation", { name: "Main navigation" });
    for (const item of navItemsForRole(role)) {
      await expect(nav.getByText(item.label, { exact: true })).toBeVisible();
    }
    const offered = new Set(navItemsForRole(role).map(i => i.label));
    const everything = new Set(
      ["employee", "teamlead", "manager"].flatMap(r => navItemsForRole(r).map(i => i.label))
    );
    for (const label of everything) {
      if (!offered.has(label)) await expect(nav.getByText(label, { exact: true })).toHaveCount(0);
    }
  });
}

test("an employee cannot deep-link to a manager page", async ({ page }) => {
  await signIn(page, "employee");
  await page.evaluate(() => { window.location.hash = "#/audit"; });
  // The router ignores a key the role does not have: the employee stays on
  // the dashboard. (The address bar keeps the typed hash; only the page
  // matters here.)
  await expect(page.getByRole("heading", { name: "Audit Trail" })).toHaveCount(0);
  await expect(page.getByText("Airfield Weather")).toBeVisible();
});

// ---------------------------------------------------------------------------
// The database boundary, asked directly.
// ---------------------------------------------------------------------------

async function apiAs(role) {
  const stack = requireStack();
  const res = await fetch(`${stack.apiUrl}/auth/v1/token?grant_type=password`, {
    method: "POST",
    headers: { apikey: stack.anonKey, "Content-Type": "application/json" },
    body: JSON.stringify({ email: USERS[role].email, password: PASSWORD }),
  });
  const { access_token } = await res.json();
  expect(access_token, `could not sign ${role} in over the API`).toBeTruthy();
  const headers = {
    apikey: stack.anonKey,
    Authorization: `Bearer ${access_token}`,
    "Content-Type": "application/json",
    Prefer: "return=representation",
  };
  return (path, init = {}) => fetch(`${stack.apiUrl}/rest/v1/${path}`, { ...init, headers });
}

test.describe("database boundary", () => {
  test("an employee reads only their own employee record", async () => {
    const api = await apiAs("employee");
    const rows = await (await api("employees?select=id")).json();
    expect(rows.map(r => r.id)).toEqual([USERS.employee.id]);
  });

  test("an employee cannot promote themselves", async () => {
    const api = await apiAs("employee");
    const res = await api(`employees?id=eq.${USERS.employee.id}`, {
      method: "PATCH", body: JSON.stringify({ role: "manager" }),
    });
    expect(res.ok).toBe(false);
    expect(sql(`select role from public.employees where id = '${USERS.employee.id}';`).trim())
      .toBe("employee");
  });

  test("the audit log is readable by a manager and by nobody else", async () => {
    // The seed itself wrote audit rows (employee inserts), so there is
    // something to see for whoever is allowed to see it.
    expect(Number(sql("select count(*) from public.audit_log;").trim())).toBeGreaterThan(0);

    for (const role of ["employee", "teamlead"]) {
      const api = await apiAs(role);
      expect(await (await api("audit_log?select=id&limit=5")).json(), role).toEqual([]);
    }
    const api = await apiAs("manager");
    const rows = await (await api("audit_log?select=id&limit=5")).json();
    expect(rows.length).toBeGreaterThan(0);
  });

  test("a signed-out caller reads nothing", async () => {
    const stack = requireStack();
    for (const table of ["employees", "leave_requests", "overtime_requests", "audit_log"]) {
      const res = await fetch(`${stack.apiUrl}/rest/v1/${table}?select=*&limit=1`, {
        headers: { apikey: stack.anonKey, Authorization: `Bearer ${stack.anonKey}` },
      });
      const body = await res.json();
      // Either an explicit refusal or an empty result is acceptable; a row is not.
      expect(Array.isArray(body) ? body : [], table).toEqual([]);
    }
  });
});
