// The sidebar items and the notification bell were clickable <div>s: no tab
// stop, no role, nothing for a screen reader. They are buttons now.

import { test, expect, signIn } from "./fixtures.mjs";

test("the sidebar can be used from the keyboard", async ({ page }) => {
  await signIn(page, "employee");
  const leave = page.getByRole("navigation", { name: "Main navigation" })
    .getByRole("button", { name: "Leave", exact: true });
  await leave.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "Leave Management" })).toBeVisible();
  await expect(leave).toHaveAttribute("aria-current", "page");
});

test("the menu and notification buttons are named", async ({ page }) => {
  await signIn(page, "employee");
  await expect(page.getByRole("button", { name: "Close menu" })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Notifications/ })).toBeVisible();
});
