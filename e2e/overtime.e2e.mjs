// Overtime: team-lead-terminal. The team lead's decision is final and the
// manager only ever looks.

import {
  test, expect, signIn, openNav, requestCard, isoDate, USERS,
} from "./fixtures.mjs";
import { OT_STATUS_LABELS } from "./lib/app-source.mjs";
import { sql } from "./lib/stack.mjs";
import { insertRequest } from "./lib/seed.mjs";

const statusOf = reason =>
  sql(`select status from public.overtime_requests where reason = '${reason}';`).trim();

function waiting(reason) {
  insertRequest("overtime_requests", {
    id: "OT-900", emp_id: USERS.employee.id, emp_name: USERS.employee.name,
    section: USERS.employee.section, work_date: isoDate(-1), hours: 2.5,
    reason, status: "pending",
  });
}

async function claim(page, { day, hours, reason }) {
  await openNav(page, "Overtime");
  await page.getByRole("button", { name: "Claim" }).click();
  await page.locator('input[type="date"]').fill(isoDate(day));
  await page.getByPlaceholder("e.g. 3.5").fill(hours);
  await page.getByPlaceholder("What was the work?").fill(reason);
  await page.getByRole("button", { name: "Submit" }).click();
}

test("an employee's overtime claim is saved as pending", async ({ page }) => {
  const reason = "E2E overtime: CCR fault call-out";
  await signIn(page, "employee");
  await claim(page, { day: -1, hours: "2.5", reason });

  await expect(requestCard(page, reason).getByText(OT_STATUS_LABELS.pending, { exact: true })).toBeVisible();
  await expect.poll(() => statusOf(reason)).toBe("pending");
  expect(sql(`select hours from public.overtime_requests where reason = '${reason}';`).trim()).toBe("2.50");
});

test("a claim dated in the future is refused by the form", async ({ page }) => {
  await signIn(page, "employee");
  await claim(page, { day: 3, hours: "2", reason: "E2E overtime: future date" });

  await expect(page.getByRole("alert")).toBeVisible();
  expect(sql("select count(*) from public.overtime_requests;").trim()).toBe("0");
});

test("a manager can see a claim but is given nothing to act on", async ({ page }) => {
  const reason = "E2E overtime: manager view";
  waiting(reason);

  await signIn(page, "manager");
  await openNav(page, "Overtime");
  await expect(requestCard(page, reason).getByText(USERS.employee.name)).toBeVisible();
  await expect(page.getByRole("button", { name: "Take Action" })).toHaveCount(0);
});

// KNOWN DEFECT 1 (see leave.e2e.mjs and e2e/README.md): the approval is sent
// as an upsert, which ot_insert_self refuses, so it is never saved.
test.fail("DEFECT 1: a team lead's overtime approval is saved", async ({ page }) => {
  const reason = "E2E overtime: team lead approves";
  waiting(reason);

  await signIn(page, "teamlead");
  await openNav(page, "Overtime");
  const card = requestCard(page, reason);
  await card.getByRole("button", { name: "Take Action" }).click();
  await card.getByRole("button", { name: "Approve" }).click();

  await expect.poll(() => statusOf(reason), { timeout: 6_000 }).toBe("approved");
});
