// Leave: the two-stage approval. An employee applies, the team lead approves
// (pending -> tl_approved), then the manager approves (tl_approved -> approved).
//
// Each stage is its own test and starts from a row placed in the database, so
// a failure names the stage that broke instead of everything after it.

import {
  test, expect, signIn, openNav, requestCard, isoDate, USERS,
} from "./fixtures.mjs";
import { STATUS_LABELS } from "./lib/app-source.mjs";
import { sql } from "./lib/stack.mjs";
import { insertRequest } from "./lib/seed.mjs";

const statusOf = reason =>
  sql(`select status from public.leave_requests where reason = '${reason}';`).trim();
const rowCount = () => Number(sql("select count(*) from public.leave_requests;").trim());

// A request as it sits in the database, waiting at the given stage.
function waiting(reason, status, extra = {}) {
  insertRequest("leave_requests", {
    id: "LR-900", emp_id: USERS.employee.id, emp_name: USERS.employee.name,
    section: USERS.employee.section, type: "Annual Leave",
    start_date: isoDate(30), end_date: isoDate(32), days: 3,
    reason, status, ...extra,
  });
}

async function applyForLeave(page, { from, to, reason }) {
  await openNav(page, "Leave");
  await page.getByRole("button", { name: "Apply" }).click();
  const dates = page.locator('input[type="date"]');
  await dates.nth(0).fill(isoDate(from));
  await dates.nth(1).fill(isoDate(to));
  await page.getByPlaceholder("Reason...").fill(reason);
  await page.getByRole("button", { name: "Submit" }).click();
}

test("an employee's leave request is saved as pending", async ({ page }) => {
  const reason = "E2E leave: family visit";
  await signIn(page, "employee");
  await applyForLeave(page, { from: 30, to: 32, reason });

  await expect(requestCard(page, reason).getByText(STATUS_LABELS.pending, { exact: true })).toBeVisible();
  // The card appears before the write lands; the row is what the team lead loads.
  await expect.poll(() => statusOf(reason)).toBe("pending");
  expect(sql(`select days from public.leave_requests where reason = '${reason}';`).trim()).toBe("3");
});

test("the form refuses a request whose end date is before its start", async ({ page }) => {
  await signIn(page, "employee");
  await applyForLeave(page, { from: 90, to: 85, reason: "E2E leave: invalid dates" });

  await expect(page.getByRole("alert")).toBeVisible();
  expect(rowCount()).toBe(0);
});

test("the team lead is offered a pending request to act on", async ({ page }) => {
  const reason = "E2E leave: waiting for team lead";
  waiting(reason, "pending");

  await signIn(page, "teamlead");
  await openNav(page, "Approvals");
  const card = requestCard(page, reason);
  await expect(card.getByText(USERS.employee.name)).toBeVisible();
  await expect(card.getByRole("button", { name: "Take Action" })).toBeVisible();
});

// ---------------------------------------------------------------------------
// KNOWN DEFECTS. Each test below states the CORRECT behaviour and is marked
// test.fail(), so the suite reports it as "expected failure" today and turns
// RED the moment the defect is fixed, which is the prompt to remove the marker.
// See e2e/README.md, "Known defects".
//
// Defect 1: the app saves every change with upsert (INSERT ... ON CONFLICT DO
// UPDATE). Postgres applies the INSERT policy to an upsert before it looks for
// a conflict, and lr_insert_self only admits the requester's own row with
// status 'pending'. So an approval, a rejection or a withdrawal is refused
// with "new row violates row-level security policy" and never saved. The
// screen shows the new status until the next reload.
// ---------------------------------------------------------------------------

test.fail("DEFECT 1: a team lead's approval is saved", async ({ page }) => {
  const reason = "E2E leave: team lead approves";
  waiting(reason, "pending");

  await signIn(page, "teamlead");
  await openNav(page, "Approvals");
  const card = requestCard(page, reason);
  await card.getByRole("button", { name: "Take Action" }).click();
  await card.getByPlaceholder("Comment...").fill("Cover arranged");
  await card.getByRole("button", { name: "Approve" }).click();

  await expect.poll(() => statusOf(reason), { timeout: 6_000 }).toBe("tl_approved");
});

test.fail("DEFECT 1: a manager's final approval is saved", async ({ page }) => {
  const reason = "E2E leave: manager approves";
  waiting(reason, "tl_approved", { tl_comment: "Cover arranged", tl_name: USERS.teamlead.name });

  await signIn(page, "manager");
  await openNav(page, "Approvals");
  const card = requestCard(page, reason);
  await card.getByRole("button", { name: "Take Action" }).click();
  await card.getByRole("button", { name: "Approve" }).click();

  await expect.poll(() => statusOf(reason), { timeout: 6_000 }).toBe("approved");
});

test.fail("DEFECT 1: an employee's withdrawal is saved", async ({ page }) => {
  const reason = "E2E leave: withdrawn before review";
  waiting(reason, "pending");

  await signIn(page, "employee");
  await openNav(page, "Leave");
  await requestCard(page, reason).getByRole("button", { name: "Withdraw" }).click();

  await expect.poll(() => statusOf(reason), { timeout: 6_000 }).toBe("withdrawn");
});

// Defect 2: request IDs (LR-005, LR-006, ...) come from a counter kept in the
// browser's localStorage, starting at 5, not from the database. A browser that
// has never been used for the portal therefore issues LR-005 again. For the
// same employee the second request silently overwrites the first.

test.fail("DEFECT 2: requests made from two browsers are both kept", async ({ page }) => {
  await signIn(page, "employee");
  await applyForLeave(page, { from: 30, to: 31, reason: "E2E leave: from the first device" });
  await expect.poll(rowCount).toBe(1);

  // A second device: same person, no stored counter.
  await page.evaluate(() => window.localStorage.clear());
  await signIn(page, "employee");
  await applyForLeave(page, { from: 50, to: 51, reason: "E2E leave: from the second device" });

  await expect.poll(rowCount, { timeout: 6_000 }).toBe(2);
});
