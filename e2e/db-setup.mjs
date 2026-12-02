// Build the local end-to-end database from nothing.
//
//   npm run e2e:db
//
// 1. starts the local Supabase stack (Docker) if it is not already up
// 2. wipes it, so the result never depends on what a previous run left behind
// 3. applies the repository's supabase_*.sql migrations in README order
// 4. creates the three test accounts
//
// Step 3 is a test in its own right: it is the only place the migrations are
// run against a FRESH database, which is exactly what the README promises a
// new Supabase project can do. If a migration starts depending on something
// only production has, this is where it shows.

import fs from "node:fs";
import path from "node:path";
import {
  ROOT, EXCLUDED_SERVICES, supabase, stackInfo, requireStack, assertLocal, sql,
} from "./lib/stack.mjs";
import { MIGRATION_ORDER } from "./lib/migrations.mjs";
import { seed, USERS } from "./lib/seed.mjs";

const log = m => console.log("[e2e:db] " + m);

if (!stackInfo()) {
  log("starting the local Supabase stack (first run downloads the images)…");
  supabase(["start", "-x", EXCLUDED_SERVICES]);
}
assertLocal(requireStack().apiUrl);

log("resetting the local database…");
// There is no supabase/migrations directory, so a reset leaves an empty
// database with only Supabase's own schemas (auth, storage, …) in it.
supabase(["db", "reset", "--no-seed"]);

for (const [i, file] of MIGRATION_ORDER.entries()) {
  const text = fs.readFileSync(path.join(ROOT, file), "utf8");
  sql(text, { label: `migration ${i + 1}/${MIGRATION_ORDER.length} ${file}` });
  log(`applied ${String(i + 1).padStart(2)}/${MIGRATION_ORDER.length}  ${file}`);
}

// PostgREST caches the schema; without this the first request after a reset
// can be answered from the empty schema it saw at start-up.
sql("notify pgrst, 'reload schema';");

await seed();
log("seeded test accounts: " + Object.values(USERS).map(u => u.email).join(", "));
log("ready.");
