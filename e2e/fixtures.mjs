// Shared test fixture.
//
// THE IMPORTANT PART: the tests load the unmodified production bundle, and
// that bundle has the production Supabase URL compiled into it
// (src/supabasePortal.js). Nothing is rebuilt with a test URL. Instead every
// request the page makes to the production host is answered from the local
// stack, here, before it leaves the machine:
//
//   browser -> https://<prod-ref>.supabase.co/rest/v1/...   (never sent)
//           -> http://127.0.0.1:54321/rest/v1/...           (what is fetched)
//
// So the suite exercises exactly the code users run, and cannot write to the
// real database: a request to the production host is either rewritten to
// 127.0.0.1 or aborted. There is no code path that lets one through.
//
// Anything else that is not local (weather, fonts, …) is aborted too, so the
// tests do not depend on the internet and do not send traffic anywhere.

import { test as base, expect } from "@playwright/test";
import { SUPABASE_URL, SUPABASE_KEY } from "../src/supabasePortal.js";
import { requireStack, assertLocal } from "./lib/stack.mjs";
import { USERS, PASSWORD, clearRequests } from "./lib/seed.mjs";

const PROD = new URL(SUPABASE_URL);
const isLocalHost = h => h === "127.0.0.1" || h === "localhost";

export const test = base.extend({
  // Requests that were refused outright. A spec can assert on this; the
  // fixture itself fails the test if the production host was ever contacted.
  blocked: async ({}, use) => { await use([]); },

  // Every test starts with no requests and no notifications, so no spec
  // depends on what another one left behind.
  cleanRequests: [async ({}, use) => { clearRequests(); await use(); }, { auto: true }],

  context: async ({ context, blocked }, use) => {
    const stack = requireStack();
    assertLocal(stack.apiUrl);
    const local = new URL(stack.apiUrl);

    await context.route("**/*", async route => {
      const req = route.request();
      const url = new URL(req.url());

      if (isLocalHost(url.hostname)) return route.continue();

      if (url.hostname === PROD.hostname) {
        const target = new URL(url.pathname + url.search, local);
        const headers = { ...req.headers() };
        // The bundle sends the production publishable key. The local stack
        // has its own; swap it wherever the production one appears. A signed-
        // in user's JWT was issued by the local stack and passes through.
        if (headers.apikey === SUPABASE_KEY) headers.apikey = stack.anonKey;
        if (headers.authorization === `Bearer ${SUPABASE_KEY}`) {
          headers.authorization = `Bearer ${stack.anonKey}`;
        }
        delete headers.host;
        try {
          const response = await route.fetch({ url: target.toString(), headers });
          return route.fulfill({ response });
        } catch {
          // The page navigated away or the test ended mid-request.
          return route.abort().catch(() => {});
        }
      }

      blocked.push(req.url());
      return route.abort();
    });

    // Realtime is a websocket to the production host. It is held open and
    // never connected anywhere: the app falls back to reloading on demand,
    // and the specs reload explicitly when they switch user.
    await context.routeWebSocket(/.*/, ws => {
      ws.onMessage(() => {});
    });

    // Blocking the service worker (playwright.config.mjs) means
    // navigator.serviceWorker.ready never resolves, and the app's logout
    // awaits it to unsubscribe from push before signing out. Removing
    // PushManager makes the app treat push as unsupported, which is the
    // branch a browser without push takes, and logout proceeds.
    await context.addInitScript(() => { delete window.PushManager; });

    await use(context);
  },
});

export { expect, USERS, PASSWORD };

/** Sign in through the real login form and wait for the portal to come up. */
export async function signIn(page, who) {
  const user = typeof who === "string" ? USERS[who] : who;
  await page.goto("/");
  await page.getByPlaceholder("your.name@adbsafegate.com").fill(user.email);
  await page.getByPlaceholder("Enter password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign In" }).click();
  await expect(page.getByRole("navigation", { name: "Main navigation" })).toBeVisible();
  return user;
}

/** Open a page from the sidebar by its visible label. */
export async function openNav(page, label) {
  await page
    .getByRole("navigation", { name: "Main navigation" })
    .getByText(label, { exact: true })
    .click();
}

/** Sign out through the header button and wait for the login form. */
export async function signOut(page) {
  await page.getByRole("button", { name: "Logout", exact: true }).click();
  await expect(page.getByRole("button", { name: "Sign In" })).toBeVisible();
}

/**
 * The card for one request, found by its reason text. Each spec uses a reason
 * that is unique to it, so this never matches a card from another spec.
 */
export function requestCard(page, reason) {
  return page.getByText(reason, { exact: true }).locator("..");
}

/** YYYY-MM-DD for today + n days, in the browser's (and the runner's) local time. */
export function isoDate(offsetDays) {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const p = n => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
