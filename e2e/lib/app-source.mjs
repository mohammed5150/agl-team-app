// The one place the end-to-end suite reads application source.
//
// src/*.js is written as ES modules, but package.json has no "type" field, so
// to Node those files are CommonJS by declaration. Node 22 notices the import/
// export syntax and loads them as ES modules anyway; Node 20 (what CI runs)
// does not, and importing them directly failed there with
//
//   SyntaxError: Named export 'SUPABASE_KEY' not found. The requested module
//   '../src/supabasePortal.js' is a CommonJS module
//
// So the names the specs need are bundled with esbuild (already what builds
// the app) into one real .mjs file and imported from that. It behaves the
// same on every Node version, and the values are still the app's own: the
// specs never keep a second copy of a label or a URL that could drift.

import esbuild from "esbuild";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { ROOT } from "./stack.mjs";

const entry = `
  export { SUPABASE_URL, SUPABASE_KEY } from "./src/supabasePortal.js";
  export { STATUS_LABELS, OT_STATUS_LABELS } from "./src/constants.js";
  export { navItemsForRole } from "./src/nav.js";
  export { NOT_REGISTERED_MESSAGE } from "./src/teamDirectory.js";
`;

const result = esbuild.buildSync({
  stdin: { contents: entry, resolveDir: ROOT, loader: "js" },
  bundle: true,
  format: "esm",
  platform: "node",
  write: false,
  logLevel: "silent",
  // The same production values build.js compiles in: demo data off.
  define: {
    __SHOW_DEMO__: "false",
    __EMBED_TEAM_DIRECTORY__: "false",
    __APP_VERSION__: JSON.stringify("e2e"),
  },
});

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agl-e2e-src-"));
const file = path.join(dir, "app-source.bundle.mjs");
fs.writeFileSync(file, result.outputFiles[0].text);
const mod = await import(pathToFileURL(file).href);
fs.rmSync(dir, { recursive: true, force: true });

export const {
  SUPABASE_URL, SUPABASE_KEY,
  STATUS_LABELS, OT_STATUS_LABELS,
  navItemsForRole,
  NOT_REGISTERED_MESSAGE,
} = mod;
