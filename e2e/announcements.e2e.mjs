// Announcements and notification read-state: single-record changes that are
// written to the database when the user acts, and shown only once the
// database has accepted them.

import { test, expect, signIn, signOut, openNav, USERS } from "./fixtures.mjs";
import { sql } from "./lib/stack.mjs";

const count = (where = "true") =>
  Number(sql(`select count(*) from public.announcements where ${where};`).trim());

test.beforeEach(() => {
  // Not covered by the per-test clean-up in fixtures.mjs, which only clears
  // what the request specs create.
  sql("delete from public.announcements where title like 'E2E %';");
});

async function post(page, title) {
  await openNav(page, "Announcements");
  await page.getByRole("button", { name: "Post Announcement" }).click();
  await page.getByPlaceholder("e.g. LVO Operations Alert").fill(title);
  await page.getByPlaceholder("Write the full announcement here...").fill("Runway 13L edge lights: night checks moved to 02:00.");
  await page.getByRole("button", { name: "Post", exact: true }).click();
}

test("a posted announcement is saved and every team member is notified", async ({ page }) => {
  const title = "E2E announcement: night checks";
  await signIn(page, "manager");
  await post(page, title);

  await expect(page.getByText(title, { exact: true })).toBeVisible();
  await expect.poll(() => count(`title = '${title}'`)).toBe(1);
  await expect.poll(() => Number(sql(
    `select count(*) from public.notifications where type = 'announcement' and to_user = '${USERS.employee.id}';`
  ).trim())).toBe(1);
  await signOut(page);

  await signIn(page, "employee");
  await openNav(page, "Announcements");
  await expect(page.getByText(title, { exact: true })).toBeVisible();
});

test("a deleted announcement is removed from the database, not only from the screen", async ({ page }) => {
  const title = "E2E announcement: to be deleted";
  await signIn(page, "manager");
  await post(page, title);
  await expect.poll(() => count(`title = '${title}'`)).toBe(1);

  await page.getByRole("button", { name: `Delete announcement: ${title}` }).click();
  await expect(page.getByText(title, { exact: true })).toHaveCount(0);
  await expect.poll(() => count(`title = '${title}'`), { timeout: 6_000 }).toBe(0);

  // And it stays gone after a reload.
  await page.reload();
  await openNav(page, "Announcements");
  await expect(page.getByRole("button", { name: "Post Announcement" })).toBeVisible();
  await expect(page.getByText(title, { exact: true })).toHaveCount(0);
});

test("only someone the database lets delete an announcement is offered the button", async ({ page }) => {
  const title = "E2E announcement: team lead view";
  sql(`insert into public.announcements (id, title, message, priority, target, by_user)
       values ('ANN-E2E-1', '${title}', 'body', 'info', 'all', 'Mia Manager');`);

  await signIn(page, "teamlead");
  await openNav(page, "Announcements");
  await expect(page.getByText(title, { exact: true })).toBeVisible();
  // ann_delete_mgr: only a manager may delete.
  await expect(page.getByRole("button", { name: `Delete announcement: ${title}` })).toHaveCount(0);
});

test("opening a notification marks it read in the database", async ({ page }) => {
  sql(`insert into public.notifications (id, to_user, type, message, read)
       values ('NF-E2E-1', '${USERS.employee.id}', 'approved', 'E2E notification: leave approved', false),
              ('NF-E2E-2', '${USERS.employee.id}', 'approved', 'E2E notification: second one', false);`);
  const unread = () => Number(sql(
    `select count(*) from public.notifications where to_user = '${USERS.employee.id}' and not read;`
  ).trim());

  await signIn(page, "employee");
  await page.getByRole("button", { name: "Notifications, 2 unread" }).click();
  await page.getByText("E2E notification: leave approved").click();
  await expect.poll(unread).toBe(1);

  await page.getByRole("button", { name: /^Notifications/ }).click();
  await page.getByRole("button", { name: /mark all/i }).click();
  await expect.poll(unread).toBe(0);
});

test("a delete the database does not carry out leaves the announcement on screen and is reported", async ({ page }) => {
  const title = "E2E announcement: already gone";
  sql(`insert into public.announcements (id, title, message, priority, target, by_user)
       values ('ANN-E2E-2', '${title}', 'body', 'info', 'all', 'Mia Manager');`);

  await signIn(page, "manager");
  await openNav(page, "Announcements");
  await expect(page.getByText(title, { exact: true })).toBeVisible();

  // Someone else removes it first. This manager's page still shows it.
  sql("delete from public.announcements where id = 'ANN-E2E-2';");
  await page.getByRole("button", { name: `Delete announcement: ${title}` }).click();

  await expect(page.getByText("Couldn't delete the announcement")).toBeVisible();
  // Nothing was confirmed, so nothing was removed from the screen.
  await expect(page.getByText(title, { exact: true })).toBeVisible();
  await expect.poll(() => sql(
    "select message from public.client_errors where kind = 'sync' order by occurred_at desc limit 1;"
  ).trim()).toContain("[announcements]");
});
