// Runs once before the suite: confirm the local stack is there, and put the
// database back to the known starting state.

import fs from "node:fs";
import path from "node:path";
import { ROOT, requireStack } from "./lib/stack.mjs";
import { seed } from "./lib/seed.mjs";

export default async function globalSetup() {
  if (!fs.existsSync(path.join(ROOT, "dist", "app.js"))) {
    throw new Error("[e2e] dist/app.js is missing; run `npm run build` first (or use `npm run e2e`).");
  }
  const stack = requireStack();
  // Hand the stack details to the workers so each one does not shell out to
  // the Supabase CLI again.
  process.env.E2E_STACK_JSON = JSON.stringify(stack);
  await seed();
}
