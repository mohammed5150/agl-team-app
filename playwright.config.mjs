// End-to-end tests: the real production bundle, in a real browser, against a
// local Supabase stack. See e2e/README.md.
//
// Run with `npm run e2e`. Nothing here is part of `npm run ci`: these tests
// need Docker, which the smoke test deliberately does not.

import { defineConfig } from "@playwright/test";

const PORT = 4173;

export default defineConfig({
  testDir: "e2e",
  // Named *.e2e.mjs, not *.spec.* or *.test.*: vitest has no config file in
  // this repository and would otherwise collect these as unit tests.
  testMatch: "**/*.e2e.mjs",
  globalSetup: "./e2e/global-setup.mjs",

  // The specs share one database and some of them hand a request from one
  // role to the next, so they run in order on a single worker.
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: 0,
  timeout: 30_000,
  expect: { timeout: 10_000 },
  reporter: process.env.CI ? [["list"], ["github"]] : [["list"]],

  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    // The app registers a service worker. Requests made from inside one are
    // invisible to page routing, so it is blocked rather than trusted.
    serviceWorkers: "block",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    launchOptions: process.env.E2E_CHROMIUM_PATH
      ? { executablePath: process.env.E2E_CHROMIUM_PATH }
      : {},
  },

  // Serves dist/ exactly as scripts/smoke.mjs does: the built bundle, not a
  // dev build. `npm run e2e` builds it first.
  webServer: {
    command: `npx serve dist -l ${PORT} --no-clipboard --no-port-switching`,
    url: `http://127.0.0.1:${PORT}`,
    reuseExistingServer: !process.env.CI,
    timeout: 30_000,
  },
});
