// saveRows replaced a single upsert that the database refused for every
// approval and withdrawal (see its comment in src/supabasePortal.js). These
// tests pin the two properties that fix depends on: new rows are INSERTed and
// existing rows UPDATEd, never upserted, and an UPDATE that changes no row is
// reported as a failure rather than mistaken for a save.

import { describe, it, expect } from "vitest";
import { splitChanges, saveRows, serviceWorkerReady } from "../src/supabasePortal.js";
import { newRecordId } from "../src/helpers.js";

// A stand-in for the supabase-js query builder that records what was asked.
function fakeClient({ updateReturns = id => [{ id }], insertError = null, updateError = null } = {}) {
  const calls = [];
  return {
    calls,
    from(table) {
      return {
        insert(rows) {
          calls.push({ op: "insert", table, rows });
          return Promise.resolve({ error: insertError });
        },
        upsert() {
          calls.push({ op: "upsert", table });
          return Promise.resolve({ error: null });
        },
        update(patch) {
          return {
            eq(col, id) {
              return {
                select() {
                  calls.push({ op: "update", table, id, patch });
                  return Promise.resolve(
                    updateError ? { error: updateError, data: null } : { error: null, data: updateReturns(id) }
                  );
                },
              };
            },
          };
        },
      };
    },
  };
}

const toDb = r => ({ id: r.id, status: r.status, emp_id: r.empId });

describe("splitChanges", () => {
  it("separates new rows from changed ones and ignores unchanged ones", () => {
    const prev = [{ id: "A", status: "pending" }, { id: "B", status: "pending" }];
    const next = [{ id: "A", status: "approved" }, { id: "B", status: "pending" }, { id: "C", status: "pending" }];
    const { inserts, updates } = splitChanges(prev, next);
    expect(inserts.map(r => r.id)).toEqual(["C"]);
    expect(updates.map(r => r.id)).toEqual(["A"]);
  });
});

describe("saveRows", () => {
  it("inserts a new row and never upserts", async () => {
    const client = fakeClient();
    const res = await saveRows(client, "leave_requests", [], [{ id: "LR-1", status: "pending", empId: "E1" }], toDb);
    expect(res.ok).toBe(true);
    expect(client.calls).toEqual([
      { op: "insert", table: "leave_requests", rows: [{ id: "LR-1", status: "pending", emp_id: "E1" }] },
    ]);
  });

  it("updates an existing row by id, without the id in the patch", async () => {
    const client = fakeClient();
    const prev = [{ id: "LR-1", status: "pending", empId: "E1" }];
    const next = [{ id: "LR-1", status: "tl_approved", empId: "E1" }];
    const res = await saveRows(client, "leave_requests", prev, next, toDb);
    expect(res.ok).toBe(true);
    expect(client.calls).toEqual([
      { op: "update", table: "leave_requests", id: "LR-1", patch: { status: "tl_approved", emp_id: "E1" } },
    ]);
  });

  it("treats an update that changed no row as a failure", async () => {
    // What RLS does to a write the caller is not allowed to make: no error,
    // no row. Reporting that as success is how a refused approval went unseen.
    const client = fakeClient({ updateReturns: () => [] });
    const prev = [{ id: "LR-1", status: "pending" }];
    const next = [{ id: "LR-1", status: "approved" }];
    const res = await saveRows(client, "leave_requests", prev, next, toDb);
    expect(res.ok).toBe(false);
    expect(res.error.code).toBe("NOT_SAVED");
  });

  it("reports a database error from an insert", async () => {
    const client = fakeClient({ insertError: { code: "23505", message: "duplicate key" } });
    const res = await saveRows(client, "leave_requests", [], [{ id: "LR-1", status: "pending" }], toDb);
    expect(res).toEqual({ ok: false, error: { code: "23505", message: "duplicate key" } });
  });

  it("reports a database error from an update", async () => {
    const client = fakeClient({ updateError: { code: "42501", message: "refused" } });
    const res = await saveRows(client, "t", [{ id: 1, status: "a" }], [{ id: 1, status: "b" }], toDb);
    expect(res.ok).toBe(false);
    expect(res.error.code).toBe("42501");
  });

  it("makes no request when nothing changed", async () => {
    const client = fakeClient();
    const rows = [{ id: "LR-1", status: "pending" }];
    expect(await saveRows(client, "t", rows, rows, toDb)).toEqual({ ok: true, error: null });
    expect(client.calls).toEqual([]);
  });
});

describe("newRecordId", () => {
  it("carries the prefix and does not depend on stored state", () => {
    const id = newRecordId("LR", 1_800_000_000_000, () => 0);
    expect(id).toMatch(/^LR-[0-9A-Z]+-[2-9A-Z]{4}$/);
    expect(id).toBe(newRecordId("LR", 1_800_000_000_000, () => 0));
  });

  it("gives different ids to two requests made in the same millisecond", () => {
    const seen = new Set();
    for (let i = 0; i < 500; i++) seen.add(newRecordId("LR", 1_800_000_000_000));
    // 32^4 possibilities per millisecond; 500 draws colliding is not plausible
    // unless the random part has been dropped.
    expect(seen.size).toBeGreaterThan(490);
  });

  it("sorts by creation time for real timestamps", () => {
    // Base-36 milliseconds stay eight characters long until the year 2059, so
    // a plain string comparison orders them.
    const earlier = newRecordId("OT", Date.UTC(2026, 11, 2, 8, 0, 0), () => 0.99);
    const later = newRecordId("OT", Date.UTC(2026, 11, 2, 8, 0, 1), () => 0);
    expect(later > earlier).toBe(true);
  });
});

describe("serviceWorkerReady", () => {
  it("resolves to null instead of hanging when no service worker ever becomes ready", async () => {
    const nav = { serviceWorker: { ready: new Promise(() => {}) } };
    expect(await serviceWorkerReady(20, nav)).toBeNull();
  });

  it("resolves to the registration when one is ready", async () => {
    const reg = { scope: "/" };
    expect(await serviceWorkerReady(1000, { serviceWorker: { ready: Promise.resolve(reg) } })).toBe(reg);
  });

  it("resolves to null where service workers do not exist", async () => {
    expect(await serviceWorkerReady(20, {})).toBeNull();
  });
});
