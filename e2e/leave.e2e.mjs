// Leave: the two-stage approval. An employee applies, the team lead approves
// (pending -> tl_approved), then the manager approves (tl_approved -> approved).
//
// Each stage is its own test and starts from a row placed in the database, so
// a failure names the stage that broke instead of everything after it.

import {
  test, expect, signIn, signOut, openNav, requestCard, isoDate, USERS,
} from "./fixtures.mjs";
import { STATUS_LABELS } from "./lib/app-source.mjs";
import { sql } from "./lib/stack.mjs";
import { insertRequest } from "./lib/seed.mjs";

const statusOf = reason =>
  sql(`select status from public.leave_requests where reason = '${reason}';`).trim();
const notified = (empId, type) => Number(sql(
  `select count(*) from public.notifications where to_user = '${empId}' and type = '${type}';`
).trim());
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
// The stages below were all broken when this suite was first written: the app
// sent every change as an upsert, which the INSERT policy refuses for anything
// but the requester's own pending row. Fixed by saveRows in
// src/supabasePortal.js. A statement that RLS quietly filters would also look
// like a save on screen, which is why each test reads the row back.
// ---------------------------------------------------------------------------

test("a team lead's approval is saved", async ({ page }) => {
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

test("a manager's final approval is saved", async ({ page }) => {
  const reason = "E2E leave: manager approves";
  waiting(reason, "tl_approved", { tl_comment: "Cover arranged", tl_name: USERS.teamlead.name });

  await signIn(page, "manager");
  await openNav(page, "Approvals");
  const card = requestCard(page, reason);
  await card.getByRole("button", { name: "Take Action" }).click();
  await card.getByRole("button", { name: "Approve" }).click();

  await expect.poll(() => statusOf(reason), { timeout: 6_000 }).toBe("approved");
});

test("an employee's withdrawal is saved", async ({ page }) => {
  const reason = "E2E leave: withdrawn before review";
  waiting(reason, "pending");

  await signIn(page, "employee");
  await openNav(page, "Leave");
  await requestCard(page, reason).getByRole("button", { name: "Withdraw" }).click();

  await expect.poll(() => statusOf(reason), { timeout: 6_000 }).toBe("withdrawn");
});

// Request ids once came from a counter in the browser's localStorage, so a
// device that had never opened the portal reissued one already in use and the
// second request overwrote the first. See newRecordId in src/helpers.js.

test("requests made from two browsers are both kept", async ({ page }) => {
  await signIn(page, "employee");
  await applyForLeave(page, { from: 30, to: 31, reason: "E2E leave: from the first device" });
  await expect.poll(rowCount).toBe(1);

  // A second device: same person, no stored counter.
  await page.evaluate(() => window.localStorage.clear());
  await signIn(page, "employee");
  await applyForLeave(page, { from: 50, to: 51, reason: "E2E leave: from the second device" });

  await expect.poll(rowCount, { timeout: 6_000 }).toBe(2);
});

test("leave travels employee -> team lead -> manager and the employee sees it approved", async ({ page }) => {
  const reason = "E2E leave: the whole chain";

  await signIn(page, "employee");
  await applyForLeave(page, { from: 40, to: 41, reason });
  await expect.poll(() => statusOf(reason)).toBe("pending");
  await signOut(page);

  await signIn(page, "teamlead");
  await openNav(page, "Approvals");
  let card = requestCard(page, reason);
  await card.getByRole("button", { name: "Take Action" }).click();
  await card.getByPlaceholder("Comment...").fill("Cover arranged");
  await card.getByRole("button", { name: "Approve" }).click();
  await expect.poll(() => statusOf(reason)).toBe("tl_approved");
  // ...and the manager is told it is now waiting for them.
  await expect.poll(() => notified(USERS.manager.id, "new_request")).toBe(1);
  await signOut(page);

  await signIn(page, "manager");
  await openNav(page, "Approvals");
  card = requestCard(page, reason);
  // The team lead's comment travelled with the request.
  await expect(card.getByText("Cover arranged")).toBeVisible();
  await card.getByRole("button", { name: "Take Action" }).click();
  await card.getByRole("button", { name: "Approve" }).click();
  await expect.poll(() => statusOf(reason)).toBe("approved");
  // The requester is told by a notification row addressed to them. It is
  // written separately from the request, so wait for it before signing out.
  await expect.poll(() => notified(USERS.employee.id, "approved")).toBe(1);
  await signOut(page);

  await signIn(page, "employee");
  await openNav(page, "Leave");
  await expect(requestCard(page, reason).getByText(STATUS_LABELS.approved, { exact: true })).toBeVisible();
});

// A save the database refuses must leave a record a manager can read, with the
// table and the database's reason. The banner alone is seen by one person for
// six seconds, and the approval defect ran with nothing on file.
test("a refused save is reported with the table and the reason", async ({ page }) => {
  const reason = "E2E leave: decided elsewhere first";
  waiting(reason, "pending");

  await signIn(page, "teamlead");
  await openNav(page, "Approvals");
  const card = requestCard(page, reason);
  await card.getByRole("button", { name: "Take Action" }).click();

  // While the team lead has it open, the request is settled by someone else.
  // The team lead's screen still offers Approve, but the database will no
  // longer accept a change to this row from them.
  sql(`update public.leave_requests set status = 'approved' where reason = '${reason}';`);
  await card.getByRole("button", { name: "Approve" }).click();

  await expect(page.getByText("Couldn't save leave request changes")).toBeVisible();
  const reported = () => sql(
    "select message from public.client_errors where kind = 'sync' order by occurred_at desc limit 1;"
  ).trim();
  await expect.poll(reported).toContain("[leave_requests]");
  expect(reported()).toContain("Couldn't save leave request changes");
  // Exactly one report: the detailed one, not a second generic copy.
  expect(sql("select count(*) from public.client_errors where kind = 'sync';").trim()).toBe("1");
  expect(statusOf(reason)).toBe("approved");
});
