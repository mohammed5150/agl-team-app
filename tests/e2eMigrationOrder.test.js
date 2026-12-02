// The end-to-end database is built from e2e/lib/migrations.mjs. A migration
// added to the repository but not to that list would leave the end-to-end
// suite testing an out-of-date schema, and nothing would say so. This test
// says so.

import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { MIGRATION_ORDER, NOT_APPLIED_LOCALLY } from "../e2e/lib/migrations.mjs";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const onDisk = fs.readdirSync(ROOT).filter(f => /^supabase_.*\.sql$/.test(f)).sort();

describe("end-to-end migration list", () => {
  it("accounts for every supabase_*.sql file in the repository", () => {
    const known = new Set([...MIGRATION_ORDER, ...Object.keys(NOT_APPLIED_LOCALLY)]);
    expect(onDisk.filter(f => !known.has(f))).toEqual([]);
  });

  it("names no file that does not exist", () => {
    const missing = [...MIGRATION_ORDER, ...Object.keys(NOT_APPLIED_LOCALLY)]
      .filter(f => !onDisk.includes(f));
    expect(missing).toEqual([]);
  });

  it("lists no file twice and none in both lists", () => {
    expect(new Set(MIGRATION_ORDER).size).toBe(MIGRATION_ORDER.length);
    expect(MIGRATION_ORDER.filter(f => f in NOT_APPLIED_LOCALLY)).toEqual([]);
  });

  it("follows the order documented in README.md", () => {
    const readme = fs.readFileSync(path.join(ROOT, "README.md"), "utf8");
    const documented = [...readme.matchAll(/^\d+\. `(supabase_[a-z0-9_]+\.sql)`/gm)].map(m => m[1]);
    expect(MIGRATION_ORDER).toEqual(documented);
  });
});
