// The team uses the portal on phones. At phone width the sidebar used to open
// beside the page, leaving the content 160px and pushing Logout off the edge;
// every signed-in page scrolled sideways.

import { test, expect, USERS, PASSWORD, signOut } from "./fixtures.mjs";

test.use({ viewport: { width: 390, height: 844 } });

async function signInOnPhone(page, role) {
  await page.goto("/");
  await page.getByPlaceholder("your.name@adbsafegate.com").fill(USERS[role].email);
  await page.getByPlaceholder("Enter password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign In" }).click();
  await expect(page.getByRole("button", { name: "Open menu" })).toBeVisible();
}

const sidewaysScroll = page =>
  page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

test("on a phone the page fits the screen and the menu starts closed", async ({ page }) => {
  await signInOnPhone(page, "employee");
  const nav = page.getByRole("navigation", { name: "Main navigation" });
  await expect(nav).toBeHidden();
  expect(await sidewaysScroll(page)).toBeLessThanOrEqual(0);
  // Logout is on screen, not past the right edge.
  await expect(page.getByRole("button", { name: "Logout", exact: true })).toBeInViewport();
});

test("the menu opens as a drawer, navigates, and closes itself", async ({ page }) => {
  await signInOnPhone(page, "employee");
  await page.getByRole("button", { name: "Open menu" }).click();
  const nav = page.getByRole("navigation", { name: "Main navigation" });
  await expect(nav).toBeVisible();

  await nav.getByRole("button", { name: "Leave", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Leave Management" })).toBeVisible();
  await expect(nav).toBeHidden();
  expect(await sidewaysScroll(page)).toBeLessThanOrEqual(0);
});

test("every page a manager can open fits a phone screen", async ({ page }) => {
  await signInOnPhone(page, "manager");
  const nav = page.getByRole("navigation", { name: "Main navigation" });
  for (const label of ["Employees", "Approvals", "Leave Requests", "Overtime", "Audit Trail"]) {
    await page.getByRole("button", { name: "Open menu" }).click();
    await nav.getByRole("button", { name: label, exact: true }).click();
    await expect(nav).toBeHidden();
    expect(await sidewaysScroll(page), label).toBeLessThanOrEqual(0);
  }
});

test("signing out works from a phone", async ({ page }) => {
  await signInOnPhone(page, "teamlead");
  await signOut(page);
});
