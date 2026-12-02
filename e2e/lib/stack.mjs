// Talks to the LOCAL Supabase stack started by `supabase start`.
//
// Everything in e2e/ is local-only by construction. assertLocal() is called
// before anything that writes, so pointing these helpers at a hosted project
// by mistake is a hard stop rather than test data in the real database.

import { execFileSync, spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

// Pinned so a local run and CI use the same stack. Bump deliberately.
export const SUPABASE_CLI = "supabase@3.5.0";

// The app only needs the database, auth, the REST API and the gateway.
// Realtime is left out on purpose: the browser's websocket is stubbed by the
// test fixture (see fixtures.mjs), so nothing would ever connect to it.
export const EXCLUDED_SERVICES = [
  "studio", "imgproxy", "logflare", "vector", "edge-runtime", "postgres-meta",
  "storage-api", "mailpit", "supavisor", "realtime",
].join(",");

const NPX = process.platform === "win32" ? "npx.cmd" : "npx";

export function supabase(args, opts = {}) {
  return execFileSync(NPX, ["--yes", SUPABASE_CLI, ...args], {
    cwd: ROOT,
    encoding: "utf8",
    stdio: ["ignore", "pipe", opts.quiet ? "ignore" : "inherit"],
    shell: process.platform === "win32",
  });
}

export function assertLocal(url) {
  const host = new URL(url).hostname;
  if (host !== "127.0.0.1" && host !== "localhost") {
    throw new Error(
      `[e2e] refusing to run against ${host}. The end-to-end suite writes test ` +
      "data and must only ever target the local Supabase stack."
    );
  }
}

/** { apiUrl, anonKey, serviceKey } for the running local stack, or null. */
export function stackInfo() {
  if (process.env.E2E_STACK_JSON) return JSON.parse(process.env.E2E_STACK_JSON);
  let raw;
  try {
    raw = supabase(["status", "-o", "json"], { quiet: true });
  } catch {
    return null;
  }
  const j = JSON.parse(raw.slice(raw.indexOf("{")));
  if (!j.API_URL || !j.ANON_KEY || !j.SERVICE_ROLE_KEY) return null;
  assertLocal(j.API_URL);
  return { apiUrl: j.API_URL, anonKey: j.ANON_KEY, serviceKey: j.SERVICE_ROLE_KEY };
}

export function requireStack() {
  const info = stackInfo();
  if (!info) {
    throw new Error(
      "[e2e] the local Supabase stack is not running. Start it with `npm run e2e:db` " +
      "(needs Docker)."
    );
  }
  return info;
}

/** Name of the local Postgres container (project_id from supabase/config). */
export function dbContainer() {
  const out = execFileSync("docker", ["ps", "--format", "{{.Names}}"], { encoding: "utf8" });
  const name = out.split("\n").find(n => n.startsWith("supabase_db_"));
  if (!name) throw new Error("[e2e] no supabase_db_* container is running");
  return name;
}

/**
 * Run SQL inside the local database container. Uses the container's own psql
 * so nothing has to be installed on the host, and so the connection can only
 * ever be to the local database.
 */
export function sql(text, { label = "sql" } = {}) {
  const r = spawnSync(
    "docker",
    ["exec", "-i", dbContainer(), "psql", "-U", "postgres", "-d", "postgres",
     "-v", "ON_ERROR_STOP=1", "-q", "-At", "-f", "-"],
    { input: text, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }
  );
  if (r.status !== 0) {
    const err = (r.stderr || "").split("\n").filter(l => /ERROR|FATAL|DETAIL|CONTEXT/.test(l)).join("\n");
    throw new Error(`[e2e] ${label} failed:\n${err || r.stderr}`);
  }
  return r.stdout;
}
