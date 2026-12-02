// Sign-in. The login gate is the first thing every user meets and the one
// flow where a fault locks the whole team out.

import { test, expect, signIn, signOut, USERS, PASSWORD } from "./fixtures.mjs";
import { NOT_REGISTERED_MESSAGE } from "../src/teamDirectory.js";

const ROLE_BADGE = { employee: "Employee", teamlead: "Team Leader", manager: "Manager" };

for (const role of Object.keys(USERS)) {
  test(`${role} signs in and lands on the dashboard`, async ({ page }) => {
    const user = await signIn(page, role);
    await expect(page).toHaveURL(/#\/dashboard$/);
    await expect(page.getByText(ROLE_BADGE[role], { exact: true }).first()).toBeVisible();
    await expect(
      page.getByRole("navigation", { name: "Main navigation" })
        .getByRole("img", { name: `Avatar for ${user.name}` })
    ).toBeVisible();
  });
}

test("an address that is not an approved Team Mail ID is refused", async ({ page }) => {
  await page.goto("/");
  await page.getByPlaceholder("your.name@adbsafegate.com").fill("stranger@example.com");
  await page.getByPlaceholder("Enter password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign In" }).click();

  await expect(page.getByText(NOT_REGISTERED_MESSAGE)).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Main navigation" })).toHaveCount(0);
});

test("a wrong password does not sign an existing user in", async ({ page }) => {
  await page.goto("/");
  await page.getByPlaceholder("your.name@adbsafegate.com").fill(USERS.employee.email);
  // Strong enough to pass the first-time-password policy, so this reaches the
  // server and is refused there rather than by the client-side check.
  await page.getByPlaceholder("Enter password").fill("Wrong-but-strong-41Zq!");
  const refused = page.waitForResponse(r => /\/auth\/v1\/(token|signup)/.test(r.url()) && r.status() >= 400);
  await page.getByRole("button", { name: "Sign In" }).click();
  await refused;

  await expect(page.getByRole("button", { name: "Sign In" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Main navigation" })).toHaveCount(0);
});

test("signing out returns to the login form and ends the session", async ({ page }) => {
  await signIn(page, "employee");
  await signOut(page);
  await page.reload();
  await expect(page.getByRole("button", { name: "Sign In" })).toBeVisible();
});
