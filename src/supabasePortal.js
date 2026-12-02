export const SUPABASE_URL = "https://vzipsbecmirbkrbrpcdt.supabase.co";
export const SUPABASE_KEY = "sb_publishable_c6qyKoJaPEyTQ3-8nv7oFg_i3waClyQ";
export const supa = (typeof window !== "undefined" && window.supabase)
  ? window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY)
  : null;

export const VAPID_PUBLIC_KEY = "BPm3EK4wpAcX8cRXK86j0XqPEFKGAqOYcSxyWwe0xmN1Rasfijum1ByBaigbUpWG8bVnLQLphV34HhCVt5vvBtE";

export function urlBase64ToUint8Array(base64) {
  const padding = "=".repeat((4 - base64.length % 4) % 4);
  const b64 = (base64 + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(b64);
  const arr = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) arr[i] = raw.charCodeAt(i);
  return arr;
}

export const pushSupported = typeof window !== "undefined"
  && "serviceWorker" in navigator
  && "PushManager"   in window
  && "Notification"  in window;

export async function subscribePush(empId) {
  if (!pushSupported || !supa) return { ok: false, reason: "unsupported" };
  if (Notification.permission === "denied")
    return { ok: false, reason: "permission denied" };

  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();

  if (!sub) {
    if (Notification.permission !== "granted") {
      const perm = await Notification.requestPermission();
      if (perm !== "granted") return { ok: false, reason: "permission denied" };
    }
    try {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC_KEY),
      });
    } catch (e) {
      console.error("[push] subscribe failed:", e);
      return { ok: false, reason: e.message || "subscribe failed" };
    }
  }

  const j = sub.toJSON();
  const { error } = await supa.from("push_subscriptions").upsert({
    user_id: empId,
    endpoint: j.endpoint,
    p256dh:   j.keys.p256dh,
    auth:     j.keys.auth,
    user_agent:   typeof navigator !== "undefined" ? (navigator.userAgent || "").slice(0, 512) : null,
    last_seen_at: new Date().toISOString(),
  }, { onConflict: "endpoint" });
  if (error) {
    console.error("[push] save subscription failed:", error);
    return { ok: false, reason: error.message };
  }
  return { ok: true };
}

/**
 * navigator.serviceWorker.ready never settles when no service worker ever
 * registers (registration failed, blocked by policy, some private modes).
 * Anything awaiting it then hangs forever, and logout awaits unsubscribePush.
 * Resolves to the registration, or null once `ms` has passed.
 */
export function serviceWorkerReady(ms = 2000, nav = typeof navigator !== "undefined" ? navigator : null) {
  if (!nav || !nav.serviceWorker) return Promise.resolve(null);
  return Promise.race([
    Promise.resolve(nav.serviceWorker.ready).catch(() => null),
    new Promise(resolve => setTimeout(() => resolve(null), ms)),
  ]);
}

export async function unsubscribePush() {
  if (!pushSupported || !supa) return;
  const reg = await serviceWorkerReady();
  // No active service worker means this browser cannot hold a push
  // subscription either, so there is nothing to remove.
  if (!reg) return;
  const sub = await reg.pushManager.getSubscription();
  if (!sub) return;
  const endpoint = sub.endpoint;
  try { await sub.unsubscribe(); } catch (e) { console.warn("[push] unsubscribe error:", e); }
  try { await supa.from("push_subscriptions").delete().eq("endpoint", endpoint); } catch (e) { console.warn("[push] delete subscription error:", e); }
}

export async function sendPush(toEmpId, title, body, url = "/") {
  if (!supa) return;
  try {
    const { error } = await supa.functions.invoke("send-push", {
      body: { to: toEmpId, title, body, url },
    });
    if (error) console.warn("[push] send failed:", error);
  } catch (e) {
    console.warn("[push] send error:", e);
  }
}

export async function sendSlack({ text, title, level = "info" }) {
  if (!supa || !text) return;
  try {
    const { error } = await supa.functions.invoke("send-slack", { body: { text, title, level } });
    if (error) console.warn("[slack] send failed:", error);
  } catch (e) {
    console.warn("[slack] send error:", e);
  }
}

export const empToDb = e => ({
  id: e.id, email: e.email,
  name: e.name, section: e.section,
  designation: e.designation, shift: e.shift, role: e.role || "employee",
  nationality: e.nationality, mobile: e.mobile, emp_no: e.empNo,
  dob: e.dob || null, marital_status: e.maritalStatus, address: e.address,
  join_date: e.joinDate || null,
  emergency_contact: e.emergencyContact, emergency_name: e.emergencyName,
  passport_no: e.passportNo, passport_expiry: e.passportExpiry || null,
  visa_expiry: e.visaExpiry || null, eid_no: e.eidNo, eid_expiry: e.eidExpiry || null,
  annual_leave: e.annualLeave ?? 30, used_annual: e.usedAnnual ?? 0,
  sick_leave: e.sickLeave ?? 15, used_sick: e.usedSick ?? 0, comp_off: e.compOff ?? 0,
  roster: e.roster || {}, achievements: e.achievements || [],
  warnings: e.warnings || [], actions: e.actions || [],
  training: e.training || [], documents: e.documents || [],
  rating: e.rating || {},
  profile_finalized: !!e.profileFinalized,
  initial_password: !!e.initialPassword,
  // Offboarding deactivates rather than deleting (supabase_security_v2.sql).
  // offboarded_at is derived by the database trigger, never sent from here.
  employment_status: e.employmentStatus || "active",
  tier: e.tier || null,
  // Grading metadata from the salary standardisation exercise. Manager-only
  // at the database level (trg_guard_employee_grading).
  band: e.band || null,
  airport: e.airport || null,
  supplier: e.supplier || null,
});
export const empFromDb = r => ({
  id: r.id, email: r.email,
  name: r.name, section: r.section,
  designation: r.designation, shift: r.shift, role: r.role,
  nationality: r.nationality, mobile: r.mobile, empNo: r.emp_no,
  dob: r.dob || "", maritalStatus: r.marital_status || "", address: r.address || "",
  joinDate: r.join_date || "",
  emergencyContact: r.emergency_contact || "", emergencyName: r.emergency_name || "",
  passportNo: r.passport_no || "", passportExpiry: r.passport_expiry || "",
  visaExpiry: r.visa_expiry || "", eidNo: r.eid_no || "", eidExpiry: r.eid_expiry || "",
  annualLeave: r.annual_leave, usedAnnual: r.used_annual,
  sickLeave: r.sick_leave, usedSick: r.used_sick, compOff: r.comp_off,
  roster: r.roster || {}, achievements: r.achievements || [],
  warnings: r.warnings || [], actions: r.actions || [],
  training: r.training || [], documents: r.documents || [],
  rating: r.rating || {},
  profileFinalized: !!r.profile_finalized,
  initialPassword: !!r.initial_password,
  employmentStatus: r.employment_status || "active",
  offboardedAt: r.offboarded_at || "",
  tier: r.tier || "",
  band: r.band || null,
  airport: r.airport || null,
  supplier: r.supplier || null,
});

export const lrToDb = r => ({
  id: r.id, emp_id: r.empId, emp_name: r.empName, section: r.section,
  type: r.type, start_date: r.startDate || null, end_date: r.endDate || null,
  days: r.days, reason: r.reason, status: r.status,
  applied_on: r.appliedOn || new Date().toISOString(),
  tl_comment: r.tlComment || "", mgr_comment: r.mgrComment || "",
  tl_action_date: r.tlActionDate || null, mgr_action_date: r.mgrActionDate || null,
  tl_name: r.tlName || "", mgr_name: r.mgrName || "",
});
export const lrFromDb = r => ({
  id: r.id, empId: r.emp_id, empName: r.emp_name, section: r.section,
  type: r.type, startDate: r.start_date || "", endDate: r.end_date || "",
  days: r.days, reason: r.reason || "", status: r.status,
  appliedOn: r.applied_on || "",
  tlComment: r.tl_comment || "", mgrComment: r.mgr_comment || "",
  tlActionDate: r.tl_action_date || "", mgrActionDate: r.mgr_action_date || "",
  tlName: r.tl_name || "", mgrName: r.mgr_name || "",
});

// Overtime is team-lead-terminal: there are no mgr_* columns because a
// manager never acts on an overtime request (see supabase_overtime_bands.sql).
export const otToDb = r => ({
  id: r.id, emp_id: r.empId, emp_name: r.empName, section: r.section,
  work_date: r.workDate || null, hours: r.hours, reason: r.reason,
  status: r.status,
  applied_on: r.appliedOn || new Date().toISOString(),
  tl_comment: r.tlComment || "",
  tl_action_date: r.tlActionDate || null,
  tl_name: r.tlName || "",
  comp_off_days: r.compOffDays ?? 0,
});
export const otFromDb = r => ({
  id: r.id, empId: r.emp_id, empName: r.emp_name, section: r.section,
  workDate: r.work_date || "", hours: Number(r.hours) || 0, reason: r.reason || "",
  status: r.status,
  appliedOn: r.applied_on || "",
  tlComment: r.tl_comment || "",
  tlActionDate: r.tl_action_date || "",
  tlName: r.tl_name || "",
  compOffDays: Number(r.comp_off_days) || 0,
});

export const annToDb = a => ({
  id: a.id, title: a.title, message: a.message, priority: a.priority,
  pinned: !!a.pinned, date: a.date || new Date().toISOString(),
  by_user: a.by || "", target: a.target || "all",
});
export const annFromDb = r => ({
  id: r.id, title: r.title, message: r.message || "", priority: r.priority || "info",
  pinned: !!r.pinned, date: r.date || "", by: r.by_user || "", target: r.target || "all",
});

export const nfToDb = n => ({
  id: n.id, to_user: n.to, type: n.type, message: n.message,
  read: !!n.read, date: n.date || new Date().toISOString(),
});
export const nfFromDb = r => ({
  id: r.id, to: r.to_user, type: r.type, message: r.message || "",
  read: !!r.read, date: r.date || "",
});

/**
 * Field-level diff for rows that already exist.
 *
 * diffById tells you WHICH rows changed; upserting those sends every column,
 * so an ordinary profile save also writes `email` — the user's login ID —
 * even though it never changed. That is an unnecessary write to an immutable
 * identity column, and it makes any UPDATE OF email trigger fire spuriously.
 *
 * Returns { updates, inserts }:
 *   updates — [{ id, patch }] carrying only the columns whose value differs
 *   inserts — whole rows that had no previous version
 */
export function diffFieldsById(prev, next, toDb) {
  const prevMap = new Map(prev.map(r => [r.id, r]));
  const updates = [];
  const inserts = [];
  for (const row of next) {
    const before = prevMap.get(row.id);
    if (!before) { inserts.push(toDb(row)); continue; }
    const a = toDb(before), b = toDb(row);
    const patch = {};
    for (const k of Object.keys(b)) {
      const av = a[k], bv = b[k];
      if (av === bv) continue;
      if (typeof av === "object" && av !== null && typeof bv === "object" && bv !== null) {
        if (JSON.stringify(av) === JSON.stringify(bv)) continue;
      }
      patch[k] = bv;
    }
    if (Object.keys(patch).length) updates.push({ id: row.id, patch });
  }
  return { updates, inserts };
}

/**
 * Split what changed between two snapshots into rows that are new and rows
 * that already existed. The two must reach the database differently; see
 * saveRows.
 */
export function splitChanges(prev, next) {
  const known = new Set(prev.map(r => r.id));
  const inserts = [], updates = [];
  for (const row of diffById(prev, next)) (known.has(row.id) ? updates : inserts).push(row);
  return { inserts, updates };
}

/**
 * Write the difference between two snapshots: INSERT the new rows, UPDATE the
 * changed ones.
 *
 * This used to be a single upsert. Postgres applies a table's INSERT policy to
 * an upsert BEFORE it looks for a conflict, so a row the caller may update but
 * could not have inserted is refused outright. lr_insert_self admits only the
 * requester's own row with status 'pending', which meant a team lead's
 * approval, a manager's approval and an employee's own withdrawal were all
 * rejected with "new row violates row-level security policy" and never saved.
 * The policies are right; the statement was wrong. An UPDATE is judged by the
 * UPDATE policy alone.
 *
 * An UPDATE that RLS filters out is not an error to Postgres: it succeeds and
 * changes nothing. So each update asks for the id back, and no row returned is
 * treated as a refusal. Without that, a refused write would look like a save.
 *
 * `toDb` maps an app row to its database columns and must include `id`.
 * Returns { ok, error }. Never throws for a database refusal.
 */
export async function saveRows(client, table, prev, next, toDb) {
  const { inserts, updates } = splitChanges(prev, next);
  const jobs = [];
  if (inserts.length) {
    jobs.push(client.from(table).insert(inserts.map(toDb)).then(r => r.error || null));
  }
  for (const row of updates) {
    const { id, ...patch } = toDb(row);
    jobs.push(
      client.from(table).update(patch).eq("id", id).select("id").then(r => {
        if (r.error) return r.error;
        if (!r.data || !r.data.length) {
          return { code: "NOT_SAVED", message: `${table} ${id}: the change was refused or the row no longer exists` };
        }
        return null;
      })
    );
  }
  const errors = (await Promise.all(jobs)).filter(Boolean);
  return errors.length ? { ok: false, error: errors[0] } : { ok: true, error: null };
}

export function diffById(prev, next) {
  const prevMap = new Map(prev.map(r => [r.id, r]));
  return next.filter(r => {
    const p = prevMap.get(r.id);
    if (!p) return true;
    const keys = Object.keys(r);
    if (keys.length !== Object.keys(p).length) return true;
    return keys.some(k => {
      const rv = r[k], pv = p[k];
      if (rv === pv) return false;
      // Deep-compare plain objects/arrays that are common in this schema
      if (typeof rv === "object" && rv !== null && typeof pv === "object" && pv !== null) {
        return JSON.stringify(rv) !== JSON.stringify(pv);
      }
      return true;
    });
  });
}
