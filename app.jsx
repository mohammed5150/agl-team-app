import { theme, defaultAttMonth } from "./src/constants.js";
import { navItemsForRole } from "./src/nav.js";
import { TIERS_CAP } from "./src/rating.js";
import { INITIAL_EMPLOYEES, INITIAL_LEAVE_REQUESTS, INITIAL_ANNOUNCEMENTS, nfId, INITIAL_NOTIFICATIONS } from "./src/seedData.js";
import { nextEmpId, newRecordId } from "./src/helpers.js";
import { applyLeaveAction, newRequestRecipients } from "./src/leaveWorkflow.js";
import { applyOvertimeAction, newOvertimeRecipients } from "./src/overtimeWorkflow.js";
import { formatLeaveEvent, formatOvertimeEvent } from "./src/slackNotify.js";
import { needsOnboarding, sanitizeEmployeeEdit, canFinalizeProfile, isEmailTaken, normalizeLoginId } from "./src/onboarding.js";
import { checkApprovedTeamLogin, approveTeamLogin, NOT_REGISTERED_MESSAGE } from "./src/teamDirectory.js";
import { checkPassword } from "./src/passwordPolicy.js";
import {
  requestPasswordReset, completePasswordReset, isRecoveryLanding,
  createLoginThrottle, throttleMessage, sendResetForEmployee,
} from "./src/authFlows.js";
import { canSetRatingTier, canViewAuditLog, canOffboardEmployee } from "./src/authz.js";
import { auditFromDb } from "./src/auditLog.js";
import { classifyPortalLoad, degradedMessage, mergeRoster, LOAD_FAILED_MESSAGE } from "./src/portalLoad.js";
import { installErrorReporting, setRoute, reportError, describeSyncFailure } from "./src/errorReporter.js";
import { supa, subscribePush, unsubscribePush, sendPush, sendSlack, diffFieldsById, empToDb, empFromDb, lrToDb, lrFromDb, otToDb, otFromDb, annToDb, annFromDb, nfToDb, nfFromDb, saveRows, pushSupported } from "./src/supabasePortal.js";
import { Logo, Bd, Bt } from "./src/uiPrimitives.jsx";
import { LoginPage } from "./src/LoginPage.jsx";
import { ErrorBoundary } from "./src/ErrorBoundary.jsx";
import { AnnPg } from "./src/components/AnnouncementsPage.jsx";
import { AttPg, MyAtt } from "./src/components/AttendancePage.jsx";
import { ChPw } from "./src/components/ChangePassword.jsx";
import { ResetPassword } from "./src/components/ResetPassword.jsx";
import { EDash } from "./src/components/DashboardEmployee.jsx";
import { MDash } from "./src/components/DashboardManager.jsx";
import { MyDocs, DocsMgmt } from "./src/components/DocumentsPage.jsx";
import { LeaveCalendar } from "./src/components/LeaveCalendar.jsx";
import { LvPg, ApPg } from "./src/components/LeavePage.jsx";
import { OtPg } from "./src/components/OvertimePage.jsx";
import { NotifPanel } from "./src/components/NotifPanel.jsx";
import { Perf } from "./src/components/PerformancePage.jsx";
import { Prof } from "./src/components/Profile.jsx";
import { Onboarding } from "./src/components/Onboarding.jsx";
import { Team } from "./src/components/TeamPage.jsx";
import { AuditPage } from "./src/components/AuditPage.jsx";
import { MyTr, TrMgmt } from "./src/components/TrainingPage.jsx";
import { Ic } from "./src/components/icons.jsx";

const { useState, useCallback, useEffect, useRef } = React;

// Below this width the sidebar is a drawer. Matches the .hide-md breakpoint
// in index.html.
const MOBILE_QUERY = "(max-width: 768px)";

function App() {
  const [currentUser, setCurrentUser] = useState(null);
  const [loginId, setLoginId] = useState("");
  const [loginPassword, setLoginPassword] = useState("");
  const [loginError, setLoginError] = useState("");
  const [loginSubmitting, setLoginSubmitting] = useState(false);
  const [nav, setNav] = useState("dashboard");
  // On a phone the sidebar is a drawer over the page, closed until asked for.
  // It used to open at 230px beside the content on every screen, which left a
  // 390px phone 160px of page and pushed Logout off the edge.
  const [isMobile, setIsMobile] = useState(
    () => typeof window !== "undefined" && !!window.matchMedia && window.matchMedia(MOBILE_QUERY).matches
  );
  const [sidebarOpen, setSidebarOpen] = useState(() => !isMobile);
  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia(MOBILE_QUERY);
    const onChange = e => { setIsMobile(e.matches); setSidebarOpen(!e.matches); };
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  const [employees, setEmployees] = useState(INITIAL_EMPLOYEES);
  const [viewEmployee, setViewEmployee] = useState(null);
  const [leaveRequests, setLeaveRequests] = useState(INITIAL_LEAVE_REQUESTS);
  const [overtimeRequests, setOvertimeRequests] = useState([]);
  const [notifications, setNotifications] = useState(INITIAL_NOTIFICATIONS);
  const [announcements, setAnnouncements] = useState(INITIAL_ANNOUNCEMENTS);
  const [selectedMonth, setSelectedMonth] = useState(defaultAttMonth());
  const [showNotif, setShowNotif] = useState(false);
  const [syncError, setSyncError] = useState("");
  // A write the database did not accept: show the banner, and report it with
  // the table and the database's own reason. The ref tells the banner effect
  // further down that this banner has already been reported in detail, so it
  // is not filed a second time without the detail.
  const syncDetailedRef = useRef("");
  const failSync = useCallback((banner, table, error) => {
    reportError({ kind: "sync", message: describeSyncFailure(banner, table, error) });
    syncDetailedRef.current = banner;
    setSyncError(banner);
  }, []);
  // "Skip for now" only defers onboarding for this session; it is never persisted.
  const [onboardingSkipped, setOnboardingSkipped] = useState(false);
  // Audit entries are fetched on demand rather than with the rest of the
  // portal: the table grows without bound, only managers can read it, and most
  // sessions never open the page.
  const [auditEntries, setAuditEntries] = useState([]);
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditError, setAuditError] = useState("");
  // Non-blocking notice for a PARTIAL load — the roster arrived but one of the
  // secondary tables did not. The portal opens; the banner stops an empty
  // Leave page from reading as "you have no leave requests".
  const [loadNotice, setLoadNotice] = useState("");
  // Set while a password-recovery session from an emailed link is live. The
  // reset screen renders ahead of everything else, so a half-finished reset
  // cannot leak into the portal.
  const [recovery, setRecovery] = useState(
    () => (isRecoveryLanding() ? { email: "" } : null)
  );
  // True from first paint until the stored session has been checked and, if
  // there is one, the portal data has loaded. Without it the app rendered the
  // SIGN-IN FORM during that window: every returning user saw a flash of the
  // login page, and anyone whose load was slow or failed was left sitting on
  // it — typing a correct password, watching "Signing in…", and landing back
  // on the same form with nothing said. That is what "it isn't opening" looks
  // like from the far side of the screen.
  const [booting, setBooting] = useState(() => !!supa);
  // A load that failed for system reasons (not a credentials problem). Held
  // separately from loginError because the session is still valid and the
  // right offer is Retry, not Sign in again.
  const [bootError, setBootError] = useState("");
  const [bootRetrying, setBootRetrying] = useState(false);

  // --- Persistence: Supabase Auth + Supabase DB (tables RLS-protected)
  //   Data is only loaded once the user has an authenticated session.
  const LOCAL_KEY = "adb-portal-local-v2";
  const hydrated = useRef(false);
  const prevEmployeesRef     = useRef([]);
  const prevLeaveRequestsRef = useRef([]);
  const prevOvertimeRef      = useRef([]);
  const prevNotificationsRef = useRef([]);
  const loadingRef = useRef(false);
  // Monotonic load counter. A load that was overtaken (the user signed out, or
  // signed in as someone else, while five selects were in flight) must not
  // write its results over the newer state — that put a signed-out user back
  // into the portal.
  const loadSeqRef = useRef(0);
  // Failed sign-in counter per address. A ref, not state: it must survive
  // re-renders without causing one, and it is deliberately per-tab — the
  // durable limit is Supabase's own, this only stops a person (or a script in
  // this tab) hammering a half-remembered password.
  const loginThrottleRef = useRef(createLoginThrottle());
  // True once a recovery session has been seen, so the auth listener does not
  // treat the sign-in Supabase performs as part of the reset as a normal login.
  const recoveryRef = useRef(isRecoveryLanding());
  // Set once the user clears their initial password, so a concurrent data
  // refetch (triggered by the change-password re-auth) can't re-flag them.
  const pwClearedRef = useRef(false);
  // Ensures the URL hash is applied to nav only once per login (deep-link
  // support) and not on every currentUser identity change.
  const hashAppliedRef = useRef(false);

  // Load UI-only state from localStorage immediately
  useEffect(() => {
    try {
      const raw = localStorage.getItem(LOCAL_KEY);
      if (raw) {
        const d = JSON.parse(raw);
        if (d && typeof d === "object") {
          if (Array.isArray(d.notifications)) setNotifications(d.notifications);
        }
      }
    } catch (e) { console.warn("[portal] localStorage parse error:", e); }
  }, []);

  // Read the roster the caller is entitled to: full rows from `employees`
  // (self only, for an ordinary employee; everyone, for a TL or manager) plus
  // the no-personal-data directory view for the rest. See mergeRoster in
  // src/portalLoad.js for why the roster now comes from two places.
  //
  // The directory query is allowed to fail without taking the load with it:
  // this code has to run against a database where the view does not exist yet
  // (it ships ahead of the migration), and against the old permissive policy
  // where `employees` already returns everything and the directory adds
  // nothing. Both degrade to exactly the previous behaviour.
  const fetchRoster = useCallback(async () => {
    const [fullR, dirR] = await Promise.all([
      supa.from("employees").select("*").order("id"),
      supa.from("employee_directory").select("*").order("id"),
    ]);
    if (dirR.error) {
      console.warn("[portal] employee_directory unavailable, using employees only:", dirR.error.message);
    }
    const full = (fullR.data || []).map(empFromDb);
    const stubs = (dirR.data || []).map(empFromDb);
    return { rows: mergeRoster(full, stubs), error: fullR.error };
  }, []);

  // Load all team data from Supabase for an authenticated user
  const loadPortalData = useCallback(async (authEmail) => {
    if (loadingRef.current) return;
    loadingRef.current = true;
    const seq = ++loadSeqRef.current;
    try {
      const [rosterR, lrsR, otsR, annsR, nfsR] = await Promise.all([
        fetchRoster(),
        supa.from("leave_requests").select("*").order("applied_on", { ascending: false }),
        supa.from("overtime_requests").select("*").order("applied_on", { ascending: false }),
        supa.from("announcements").select("*").order("date", { ascending: false }),
        supa.from("notifications").select("*").order("date", { ascending: false }),
      ]);
      // A load that has been overtaken (sign-out, or a different user signing
      // in, while these five selects were in flight) must not write its
      // results over the newer state.
      if (seq !== loadSeqRef.current) return;

      if (rosterR.error) console.error("[portal] employees load:", rosterR.error);
      if (lrsR.error)  console.error("[portal] leaves load:",    lrsR.error);
      if (otsR.error)  console.error("[portal] overtime load:",  otsR.error);
      if (annsR.error) console.error("[portal] anns load:",      annsR.error);
      if (nfsR.error)  console.error("[portal] notifs load:",    nfsR.error);

      const emps = rosterR.rows;
      // "No matching row" and "the read failed" are not the same finding, and
      // conflating them is what told the whole team they were not registered
      // employees whenever the backend hiccuped. See src/portalLoad.js.
      const verdict = classifyPortalLoad({
        employeesResult: { data: rosterR.error ? null : emps, error: rosterR.error },
        authEmail,
        secondary: { leave: lrsR, overtime: otsR, announcements: annsR, notifications: nfsR },
      });

      if (verdict.status === "load-failed") {
        console.error("[portal] roster unreadable; not treating as unregistered user");
        reportError({ kind: "sync", message: "portal load failed: " + (rosterR.error?.message || "no rows") });
        // Keep the session. The credentials were fine — making the user sign
        // in again cannot fix a server-side fault, and signing them out is
        // what turned a brief outage into a queue at the admin's desk.
        setBootError(verdict.message);
        return;
      }
      if (verdict.status === "not-registered") {
        console.warn("[portal] authenticated email has no employee record:", authEmail);
        setLoginError(verdict.message);
        await supa.auth.signOut();
        return;
      }

      const me = verdict.me;
      // If this session just cleared its initial password, don't let a stale
      // DB read (this refetch can race the change) re-flag the user.
      if (pwClearedRef.current) {
        me.initialPassword = false;
        const mi = emps.findIndex(e => e.id === me.id);
        if (mi >= 0) emps[mi] = me;
      }
      setBootError("");
      setLoadNotice(degradedMessage(verdict.degraded));
      const lrs  = (lrsR.data  || []).map(lrFromDb);
      const ots  = (otsR.data  || []).map(otFromDb);
      const anns = (annsR.data || []).map(annFromDb);
      setEmployees(emps);
      setLeaveRequests(lrs);
      setOvertimeRequests(ots);
      setAnnouncements(anns);
      prevEmployeesRef.current     = emps;
      prevLeaveRequestsRef.current = lrs;
      prevOvertimeRef.current      = ots;
      // Seed notifications if empty
      let nfs;
      if (!nfsR.data || nfsR.data.length === 0) {
        await supa.from("notifications").upsert(INITIAL_NOTIFICATIONS.map(nfToDb));
        const { data } = await supa.from("notifications").select("*").order("date", { ascending: false });
        nfs = (data || []).map(nfFromDb);
      } else {
        nfs = nfsR.data.map(nfFromDb);
      }
      setNotifications(nfs);
      prevNotificationsRef.current = nfs;
      setCurrentUser(me);

      // If this device already granted notification permission, refresh the
      // push subscription quietly. New devices will see the "Enable" button
      // in the notifications panel and opt in there.
      if (pushSupported && Notification.permission === "granted") {
        subscribePush(me.id).catch(e => console.warn("[push] refresh:", e));
      }

      // Realtime
      if (!window.__portalChannel) {
        window.__portalChannel = supa.channel("portal")
          .on("postgres_changes", { event: "*", schema: "public", table: "employees" }, async () => {
            // Must go through fetchRoster, not a bare employees select: for an
            // ordinary employee that returns only their own row, and setting
            // it directly would drop every directory stub — silently breaking
            // approval routing the moment anyone edited a profile.
            const { rows, error } = await fetchRoster();
            if (!error && rows.length) {
              prevEmployeesRef.current = rows;
              setEmployees(rows);
            }
          })
          .on("postgres_changes", { event: "*", schema: "public", table: "leave_requests" }, async () => {
            const { data } = await supa.from("leave_requests").select("*").order("applied_on", { ascending: false });
            if (data) {
              const fresh = data.map(lrFromDb);
              prevLeaveRequestsRef.current = fresh;
              setLeaveRequests(fresh);
            }
          })
          .on("postgres_changes", { event: "*", schema: "public", table: "overtime_requests" }, async () => {
            const { data } = await supa.from("overtime_requests").select("*").order("applied_on", { ascending: false });
            if (data) {
              const fresh = data.map(otFromDb);
              prevOvertimeRef.current = fresh;
              setOvertimeRequests(fresh);
            }
          })
          .on("postgres_changes", { event: "*", schema: "public", table: "announcements" }, async () => {
            const { data } = await supa.from("announcements").select("*").order("date", { ascending: false });
            if (data) {
              const fresh = data.map(annFromDb);
              setAnnouncements(fresh);
            }
          })
          .on("postgres_changes", { event: "INSERT", schema: "public", table: "notifications" }, async (payload) => {
            const fresh = nfFromDb(payload.new);
            setNotifications(p => {
              if (p.some(n => n.id === fresh.id)) return p;
              const next = [fresh, ...p];
              prevNotificationsRef.current = next;
              return next;
            });
            // Browser toast if this notif is for the logged-in user
            try {
              if (typeof window !== "undefined" && window.__currentUserId === fresh.to
                  && "Notification" in window && Notification.permission === "granted") {
                const n = new Notification("ADB AGL Portal", {
                  body: fresh.message, icon: "/icon-192.png", badge: "/icon-192.png", tag: fresh.id,
                });
                n.onclick = () => { window.focus(); n.close(); };
              }
            } catch (e) { console.warn("notif display error", e); }
          })
          .on("postgres_changes", { event: "UPDATE", schema: "public", table: "notifications" }, async (payload) => {
            const fresh = nfFromDb(payload.new);
            setNotifications(p => {
              const next = p.map(n => n.id === fresh.id ? fresh : n);
              prevNotificationsRef.current = next;
              return next;
            });
          })
          .subscribe();
      }
    } catch (e) {
      console.error("[portal] loadPortalData error:", e);
      reportError({ kind: "sync", message: "portal load threw: " + (e?.message || String(e)), stack: e?.stack });
      // Previously this was swallowed, which left the user on the sign-in
      // form with no explanation — the exact "I enter my password and nothing
      // happens" report. Say what happened and offer a retry.
      if (seq === loadSeqRef.current) setBootError(LOAD_FAILED_MESSAGE);
    } finally {
      loadingRef.current = false;
    }
  }, [setLoginError, fetchRoster]);

  // Retry after a failed load, without making the user sign in again — the
  // session is still valid, only the fetch failed.
  const retryBoot = useCallback(async () => {
    if (!supa || bootRetrying) return;
    setBootRetrying(true);
    try {
      const { data } = await supa.auth.getSession();
      const email = data?.session?.user?.email;
      if (!email) { setBootError(""); return; }   // session really is gone → login page
      setBootError("");
      await loadPortalData(email);
    } catch (e) {
      console.error("[portal] retry failed:", e);
      setBootError(LOAD_FAILED_MESSAGE);
    } finally {
      setBootRetrying(false);
    }
  }, [bootRetrying, loadPortalData]);

  // Session management: restore existing session on mount, react to sign-in/out
  useEffect(() => {
    if (!supa) { hydrated.current = true; return; }
    let mounted = true;

    const handle = async (session) => {
      if (!mounted) return;
      // A recovery session authorises exactly one thing: setting a new
      // password. Loading the portal from it would sign the user in on the
      // strength of a mailbox link alone and leave the reset half-done, so the
      // reset screen holds the session until updateUser succeeds.
      if (recoveryRef.current) {
        setRecovery({ email: session?.user?.email || "" });
        hydrated.current = true;
        setBooting(false);
        return;
      }
      try {
        if (session?.user?.email) {
          await loadPortalData(session.user.email);
        } else {
          setCurrentUser(null);
          setEmployees([]);
          setLeaveRequests([]);
          setOvertimeRequests([]);
          setAnnouncements([]);
          // No session is a perfectly good answer, not a failure — clear any
          // stale boot error so the user gets the sign-in form, not a retry
          // screen for a session that no longer exists.
          setBootError("");
        }
      } finally {
        hydrated.current = true;
        // Whatever happened, the first paint is over. Leaving this set is how
        // a spinner becomes the permanent state of the app.
        setBooting(false);
      }
    };

    // A rejection here used to be unhandled, which left `booting` set and the
    // app on its loading screen for good — the worst possible outcome for the
    // fault it is meant to explain. Fail to the sign-in form instead.
    supa.auth.getSession()
      .then(({ data }) => handle(data?.session || null))
      .catch(e => {
        console.error("[portal] getSession failed:", e);
        if (!mounted) return;
        hydrated.current = true;
        setBooting(false);
        setBootError(LOAD_FAILED_MESSAGE);
      });
    const { data: { subscription } } = supa.auth.onAuthStateChange((event, session) => {
      // supabase-js consumes the recovery token from the URL before React
      // mounts, so the hash check in useState can miss it. This event is the
      // reliable signal; latch it so the sign-in that follows is also held.
      if (event === "PASSWORD_RECOVERY") recoveryRef.current = true;
      handle(session);
    });
    return () => { mounted = false; subscription.unsubscribe(); };
  }, [loadPortalData]);

  // Save UI-only state (notifications) to localStorage
  useEffect(() => {
    if (!hydrated.current) return;
    try {
      localStorage.setItem(LOCAL_KEY, JSON.stringify({
        notifications,
      }));
    } catch (e) { console.warn("[portal] localStorage save error:", e); }
  }, [notifications]);

  // Debounced upsert: only rows that actually changed are pushed.
  // RLS policies restrict each user to writing rows they own/can manage,
  // so bulk-upserting the whole table would be rejected.
  useEffect(() => {
    if (!hydrated.current || !supa) return;
    const t = setTimeout(() => {
      const baseline = prevEmployeesRef.current;
      // Field-level diff, not row-level: an upsert writes every column, which
      // would rewrite `email` — the immutable login ID — on every profile
      // save. Existing rows get a patch of only what actually changed; brand
      // new rows (manager invites) still need the whole row.
      const { updates, inserts } = diffFieldsById(baseline, employees, empToDb);
      if (!updates.length && !inserts.length) return;
      const writes = [
        ...updates.map(u => supa.from("employees").update(u.patch).eq("id", u.id)),
        ...(inserts.length ? [supa.from("employees").upsert(inserts)] : []),
      ];
      // Only advance the diff baseline once the writes are known to have
      // landed. Advancing it unconditionally drops failed rows out of every
      // future diff, so a rejected write was never retried and local state
      // silently diverged from the database.
      Promise.all(writes)
        .then(rs => {
          const bad = rs.find(r => r.error);
          if (bad) { failSync("Couldn't save employee changes", "employees", bad.error); return; }
          if (prevEmployeesRef.current === baseline) prevEmployeesRef.current = employees;
        });
    }, 400);
    return () => clearTimeout(t);
  }, [employees, failSync]);

  useEffect(() => {
    if (!hydrated.current || !supa) return;
    const t = setTimeout(() => {
      const baseline = prevLeaveRequestsRef.current;
      // Only advance the diff baseline once the write is known to have landed.
      // Advancing it unconditionally drops failed rows out of every future
      // diff, so a rejected write was never retried and local state silently
      // diverged from the database.
      //
      // saveRows, not upsert: an approval or withdrawal sent as an upsert is
      // refused by the INSERT policy. See saveRows in src/supabasePortal.js.
      saveRows(supa, "leave_requests", baseline, leaveRequests, lrToDb)
        .then(r => {
          if (!r.ok) { failSync("Couldn't save leave request changes", "leave_requests", r.error); return; }
          if (prevLeaveRequestsRef.current === baseline) prevLeaveRequestsRef.current = leaveRequests;
        });
    }, 400);
    return () => clearTimeout(t);
  }, [leaveRequests, failSync]);

  useEffect(() => {
    if (!hydrated.current || !supa) return;
    const t = setTimeout(() => {
      const baseline = prevOvertimeRef.current;
      saveRows(supa, "overtime_requests", baseline, overtimeRequests, otToDb)
        .then(r => {
          if (!r.ok) { failSync("Couldn't save overtime changes", "overtime_requests", r.error); return; }
          if (prevOvertimeRef.current === baseline) prevOvertimeRef.current = overtimeRequests;
        });
    }, 400);
    return () => clearTimeout(t);
  }, [overtimeRequests, failSync]);

  // Announcements are no longer synced from here. They are written when the
  // user acts (addAnn / delAnn below) and shown once the database has accepted
  // the write. The compare-and-push effect that used to sit here could not
  // express a DELETE at all, so a deleted announcement only ever left the
  // screen: it was still in the database and came back on the next load.

  useEffect(() => {
    if (!hydrated.current || !supa) return;
    const t = setTimeout(() => {
      const baseline = prevNotificationsRef.current;
      // Only advance the diff baseline once the write is known to have landed.
      // Advancing it unconditionally drops failed rows out of every future
      // diff, so a rejected write was never retried and local state silently
      // diverged from the database.
      saveRows(supa, "notifications", baseline, notifications, nfToDb)
        .then(r => {
          if (!r.ok) { failSync("Couldn't save notification changes", "notifications", r.error); return; }
          if (prevNotificationsRef.current === baseline) prevNotificationsRef.current = notifications;
        });
    }, 400);
    return () => clearTimeout(t);
  }, [notifications, failSync]);

  // Load the audit trail. Capped at 500 entries — enough to answer "what
  // happened recently" without pulling a table that only grows; the CSV export
  // and the SQL editor are the right tools for a full historical review.
  //
  // MUST STAY ABOVE THE EFFECT BELOW. A dependency array is evaluated during
  // render, at the point the useEffect call is reached. This was declared 170
  // lines further down, so reaching `[nav, currentUser, loadAudit]` touched a
  // `const` still in its temporal dead zone and threw
  //   ReferenceError: Cannot access 'loadAudit' before initialization
  // on EVERY render — the whole portal died at the first paint and the
  // ErrorBoundary's "Something went wrong" was all anyone ever saw. Nothing
  // caught it: no test mounts App, and the crash needs a browser to happen.
  // eslint's no-use-before-define now fails the build on a repeat (see
  // eslint.config.js).
  const loadAudit = useCallback(async () => {
    if (!supa) return;
    setAuditLoading(true);
    setAuditError("");
    try {
      const { data, error } = await supa
        .from("audit_log")
        .select("*")
        .order("occurred_at", { ascending: false })
        .limit(500);
      if (error) {
        console.error("[audit] load:", error);
        // A missing table means the migration has not been applied yet, which
        // is a different problem from a permission refusal — say which.
        setAuditError(
          /does not exist|relation/i.test(error.message || "")
            ? "The audit_log table is missing. Apply supabase_audit_log.sql to enable the audit trail."
            : "Could not load the audit trail: " + (error.message || "unknown error")
        );
        setAuditEntries([]);
        return;
      }
      setAuditEntries((data || []).map(auditFromDb));
    } catch (e) {
      console.error("[audit] load error:", e);
      setAuditError("Could not load the audit trail. Check your connection.");
    } finally {
      setAuditLoading(false);
    }
  }, []);

  // Fetch the audit trail the first time a manager opens the page, and on
  // every subsequent visit so it does not go stale behind them.
  useEffect(() => {
    if (nav !== "audit" || !canViewAuditLog(currentUser)) return;
    loadAudit();
  }, [nav, currentUser, loadAudit]);

  // Global error handlers. Installed once, as early as possible, so a fault
  // during the first render is still reported. Reporting is fire-and-forget
  // and swallows its own failures — it can never make a fault worse.
  useEffect(() => installErrorReporting(supa), []);

  // Tell the reporter which page a fault happened on. The app's own nav key,
  // never the URL — the hash carries employee ids.
  useEffect(() => { setRoute(nav); }, [nav]);

  // Expose currentUser.id for the realtime callback to check incoming notifs
  useEffect(() => {
    if (typeof window !== "undefined") window.__currentUserId = currentUser?.id || null;
  }, [currentUser]);

  // Sync-failure toast auto-dismisses after a few seconds. The failure is
  // also reported: a save that silently did not land is the most damaging
  // fault this app has, and the toast is seen by one person for six seconds.
  useEffect(() => {
    if (!syncError) return;
    // failSync has already filed this one, with the table and the database's
    // own reason. Only the banners raised elsewhere are reported from here.
    if (syncDetailedRef.current !== syncError) reportError({ kind: "sync", message: syncError });
    syncDetailedRef.current = "";
    const t = setTimeout(() => setSyncError(""), 6000);
    return () => clearTimeout(t);
  }, [syncError]);

  // Hash routing: keep the active view in the URL (#/leave) so refreshes and
  // shared links land on the right page. Only keys valid for the user's role
  // are accepted; unknown hashes are ignored.
  //
  // Apply the incoming hash to nav exactly ONCE per login (deep-link / refresh
  // support). Keyed on the user id, and guarded so it never re-fires when the
  // currentUser object is merely replaced (profile save, initial-password flip)
  // — which previously bounced the user back to a stale hash and closed panels.
  useEffect(() => {
    if (!currentUser || hashAppliedRef.current) return;
    hashAppliedRef.current = true;
    const valid = new Set(navItemsForRole(currentUser.role).map(i => i.key));
    const k = window.location.hash.replace(/^#\/?/, "");
    if (valid.has(k)) setNav(k);
  }, [currentUser]);

  // Reset the once-per-login guard when the user signs out.
  useEffect(() => { if (!currentUser) hashAppliedRef.current = false; }, [currentUser]);

  // Respond to real hashchange events (browser back/forward, manual edits).
  // Keyed on role (a string), so replacing the currentUser object does not
  // re-attach the listener or trigger navigation side effects.
  useEffect(() => {
    const role = currentUser?.role;
    if (!role) return;
    const valid = new Set(navItemsForRole(role).map(i => i.key));
    const onHashChange = () => {
      const k = window.location.hash.replace(/^#\/?/, "");
      if (valid.has(k)) { setNav(k); setViewEmployee(null); setShowNotif(false); }
    };
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, [currentUser?.role]);

  useEffect(() => {
    if (!currentUser) return;
    const want = "#/" + nav;
    if (window.location.hash !== want) window.history.replaceState(null, "", want);
  }, [nav, currentUser]);


  // Auth errors are not guaranteed to carry a readable message: when the
  // server's error body can't be parsed, supabase-js stringifies it and the
  // "message" arrives as the literal "{}". Anything like that gets replaced
  // with the caller's fallback so the banner always says something a person
  // can act on.
  const authErrorText = (error, fallback) => {
    const m = typeof error?.message === "string" ? error.message.trim() : "";
    return m && m !== "{}" && m !== "[object Object]" ? m : fallback;
  };

  // Log in via Supabase Auth. If the auth user doesn't exist yet (first-ever
  // login for this employee), auto-sign them up with the given password.
  const login = useCallback(async () => {
    if (!supa) { setLoginError("Backend unavailable"); return; }
    const email = normalizeLoginId(loginId);
    if (!email.includes("@")) { setLoginError("Please enter your email"); return; }
    if (!loginPassword) { setLoginError("Enter your password"); return; }

    const throttle = loginThrottleRef.current;
    const wait = throttle.retryAfter(email);
    if (wait > 0) { setLoginError(throttleMessage(wait)); return; }

    setLoginSubmitting(true);
    setLoginError("");
    try {
      // Eligibility gate — asks the database (is_approved_team_login RPC)
      // before any auth call, so an unapproved address never reaches signUp.
      // This is the courteous refusal; the real enforcement is the
      // BEFORE INSERT trigger on auth.users, which refuses the account even
      // if this check is bypassed entirely.
      //
      // `approved` is three-valued: null means the check could not be made
      // (production bundles carry no local directory — see teamDirectory.js).
      // Only a definite `false` refuses here; on null we continue and let the
      // auth.users trigger give the real answer, rather than locking the team
      // out whenever the RPC hiccups.
      const { approved } = await checkApprovedTeamLogin(supa, email);
      if (approved === false) {
        setLoginError(NOT_REGISTERED_MESSAGE);
        return;
      }
      const r = await supa.auth.signInWithPassword({ email, password: loginPassword });
      if (r.error) {
        const msg = (r.error.message || "").toLowerCase();
        // "Email not confirmed" — auth user exists but hasn't clicked the email link yet
        if (msg.includes("not confirmed") || msg.includes("email not confirmed")) {
          setLoginError("Please check your inbox and click the confirmation link, then sign in again.");
          return;
        }
        // "Invalid login credentials" — wrong password, or an approved member
        // signing in for the first time. Account creation is reachable only for
        // addresses that passed the gate above, so this can no longer mint an
        // account for an arbitrary address.
        //
        // This branch SETS the account's permanent password, so it is the most
        // important place for the strength policy — and it was the one place
        // that had none. Check before signUp, because afterwards the weak
        // password is already live and only a reset can dislodge it.
        const strength = checkPassword(loginPassword, { email });
        if (!strength.ok) {
          setLoginError(
            "First time signing in? " + strength.error
            + ". This becomes your permanent password, so it has to be a strong one."
          );
          throttle.recordFailure(email);
          return;
        }
        const s = await supa.auth.signUp({ email, password: loginPassword });
        if (s.error) {
          // A 5xx here is almost always the confirmation email failing to
          // send, which the user can't fix by retyping anything.
          const fallback = s.error.status >= 500
            ? "The server could not complete your registration. Nothing is wrong with your email or password — please tell your team lead."
            : "Invalid email or password";
          setLoginError(authErrorText(s.error, fallback));
          throttle.recordFailure(email);
          return;
        }
        // If a session came back, email-confirmation is OFF → onAuthStateChange handles it.
        // Otherwise, Supabase sent a confirmation email; tell the user to check it.
        if (!s.data?.session) {
          setLoginError("We sent a confirmation email to " + email + ". Click the link, then sign in.");
          return;
        }
      }
      throttle.recordSuccess(email);
      setLoginError("");
      // onAuthStateChange will load data and set currentUser
    } catch (e) {
      // Network drop or an unexpected throw from the client library. Without
      // this the promise rejected silently and the form just sat there.
      setLoginError(authErrorText(e, "Sign-in failed — check your connection and try again."));
    } finally {
      setLoginSubmitting(false);
    }
  }, [loginId, loginPassword]);

  // Ask Supabase to email a recovery link. Wired to the login page's
  // "Forgot your password?" link.
  const requestReset = useCallback(email => requestPasswordReset(supa, email), []);

  // Finish a reset started from an emailed link. On success the recovery
  // latch is released so the normal sign-in path takes over and loads the
  // portal with the session Supabase has already established.
  const submitReset = useCallback(async (newPassword) => {
    const res = await completePasswordReset(supa, newPassword, { email: recovery?.email });
    if (!res.ok) return res;
    recoveryRef.current = false;
    // The employee's forced-change flag is satisfied by a completed reset —
    // they have just chosen a password that meets the policy.
    pwClearedRef.current = true;
    const { data } = await supa.auth.getSession();
    setRecovery(null);
    if (data?.session?.user?.email) await loadPortalData(data.session.user.email);
    return res;
  }, [recovery, loadPortalData]);

  const cancelReset = useCallback(async () => {
    recoveryRef.current = false;
    setRecovery(null);
    if (supa) { try { await supa.auth.signOut(); } catch (e) { console.warn("[reset] signOut:", e); } }
  }, []);

  const logout = useCallback(async () => {
    // Unsubscribe push first so this device stops receiving for the previous user
    try { await unsubscribePush(); } catch (e) { console.warn("[logout] push unsubscribe:", e); }
    if (supa) { try { await supa.auth.signOut(); } catch (e) { console.warn("[logout] signOut:", e); } }
    if (window.__portalChannel) { try { window.__portalChannel.unsubscribe(); } catch (e) { console.warn("[logout] channel unsubscribe:", e); } window.__portalChannel = null; }
    setLoginId(""); setLoginPassword(""); setLoginError(""); setLoginSubmitting(false);
    setNav("dashboard"); setViewEmployee(null);
    // Boot diagnostics belong to the session that produced them; carrying them
    // across a sign-out would greet the next user with the last one's error.
    setBootError(""); setLoadNotice(""); setBooting(false);
    // Clear the route hash so the next user on this device starts on the
    // dashboard instead of inheriting the previous user’s view.
    window.history.replaceState(null, "", window.location.pathname + window.location.search);
  }, []);

  const changePassword = useCallback(async (oldPw, newPw) => {
    if (!supa) return { ok: false, error: "Backend unavailable — try again shortly" };
    // Belt and braces: ChPw already checks, but changePassword is also the
    // seam anything else would call, and the policy must not depend on which
    // screen you came through.
    const strength = checkPassword(newPw, { email: currentUser.email, name: currentUser.name });
    if (!strength.ok) return { ok: false, error: strength.error };
    // Verify the old password first by re-authenticating
    const { error } = await supa.auth.signInWithPassword({ email: currentUser.email, password: oldPw });
    if (error) return { ok: false, error: "Wrong current password" };
    const upd = await supa.auth.updateUser({ password: newPw });
    if (upd.error) {
      console.error(upd.error);
      return { ok: false, error: upd.error.message || "Could not update your password" };
    }
    // Persist the cleared flag directly. The re-auth above fires an auth event
    // that refetches employees; relying on the debounced upsert would lose the
    // race (the refetch resets the diff baseline before it runs). The ref makes
    // the concurrent refetch preserve the cleared value too.
    pwClearedRef.current = true;
    const dbw = await supa.from("employees").update({ initial_password: false }).eq("id", currentUser.id);
    if (dbw.error) console.error("[pw] clear initial flag:", dbw.error);
    setEmployees(p => p.map(e => e.id === currentUser.id ? { ...e, initialPassword: false } : e));
    setCurrentUser(p => ({ ...p, initialPassword: false }));
    setNav("dashboard");
    return { ok: true };
  }, [currentUser]);

  // Manager sends a reset link for someone else. Goes through the same public
  // endpoint the user could have used themselves — the service_role key the
  // admin API needs must never reach a browser.
  const sendResetFor = useCallback(emp => sendResetForEmployee(supa, emp), []);

  // Approve a Team Mail ID. Manager-only, enforced by the RPC itself.
  const approveLogin = useCallback(
    (email, label) => approveTeamLogin(supa, email, label), []);

  // Offboard, suspend or reactivate. The reason is stamped into the audit
  // entry for this transaction via app.audit_reason, so the trail says WHY
  // and not just what — which is the whole difference between an audit log
  // and a change log. offboarded_at is set by the database trigger.
  const setEmploymentStatus = useCallback(async (emp, status, reason) => {
    if (!supa) return { ok: false, message: "Backend unavailable — try again shortly" };
    if (!canOffboardEmployee(currentUser)) {
      return { ok: false, message: "Only a manager can change employment status" };
    }
    if (emp.id === currentUser.id) {
      return { ok: false, message: "You cannot change your own employment status" };
    }
    // One RPC rather than set_config + update: set_config(..., true) is
    // transaction-local and PostgREST runs each request in its own
    // transaction, so two calls would lose the reason before the trigger
    // could read it. set_employment_status does both in one.
    const { error } = await supa.rpc("set_employment_status", {
      p_emp_id: emp.id,
      p_status: status,
      p_reason: reason || null,
    });
    if (error) {
      console.error("[admin] employment status:", error);
      return { ok: false, message: error.message || "Could not change the status" };
    }
    setEmployees(p => p.map(e => e.id === emp.id ? { ...e, employmentStatus: status } : e));
    if (viewEmployee?.id === emp.id) setViewEmployee(p => ({ ...p, employmentStatus: status }));
    const verb = status === "active" ? "reactivated" : status;
    return { ok: true, message: `${emp.name} is now ${verb}.` };
  }, [currentUser, viewEmployee]);

  const saveProfile = useCallback(u => {
    setEmployees(p => p.map(e => e.id === u.id ? { ...e, ...u } : e));
    if (viewEmployee?.id === u.id) setViewEmployee(p => ({ ...p, ...u }));
    if (currentUser?.id === u.id) setCurrentUser(p => ({ ...p, ...u }));
  }, [viewEmployee, currentUser]);

  // Manager creates an "invite" row. The employee will sign up with this email
  // via Supabase auth and be matched to the row by email in loadPortalData.
  // Async because the approved-address check is now a database round trip:
  // production bundles no longer embed the Team Mail ID list (see
  // src/teamDirectory.js — it was leaking 35 personal addresses into a public
  // bundle), so the answer has to come from the is_approved_team_login RPC.
  const addInviteEmployee = useCallback(async ({ email, name, section, designation, role, tier }) => {
    const trimmedEmail = (email || "").trim().toLowerCase();
    if (!trimmedEmail || !name?.trim()) {
      return { ok: false, error: "Email and name are required" };
    }
    if (isEmailTaken(employees, trimmedEmail)) {
      return { ok: false, error: "That email is already registered" };
    }
    // The login gate only admits approved Team Mail IDs, so creating a row for
    // any other address would produce an employee who can never sign in. Refuse
    // it here rather than leave a locked-out record behind.
    //
    // Only a definite `false` refuses. On null (RPC unreachable) we proceed:
    // trg_guard_employee_email_approved refuses the INSERT server-side, so the
    // worst case is a rejected write rather than a silently blocked manager.
    const { approved } = await checkApprovedTeamLogin(supa, trimmedEmail);
    if (approved === false) {
      // notApproved lets the invite form offer to approve it in place — a
      // manager should not need a developer with SQL access to onboard a
      // new joiner.
      return {
        ok: false,
        notApproved: true,
        error: "That email is not on the approved Team Mail ID list yet, so it "
             + "could not sign in.",
      };
    }
    const id = nextEmpId(employees, role);
    const newEmp = {
      id,
      email: trimmedEmail,
      name: name.trim(),
      section: section || "",
      designation: designation || "",
      shift: "",
      role: role || "employee",
      initialPassword: true,
      profileFinalized: false,
      annualLeave: 30, usedAnnual: 0,
      sickLeave: 15,  usedSick: 0,
      compOff: 0,
      roster: {}, achievements: [], warnings: [], actions: [],
      training: [], documents: [],
      rating: {},
      tier: tier || "",
    };
    setEmployees(p => [...p, newEmp]);
    return { ok: true, id };
  }, [employees]);

  // Bulk invite from a parsed CSV. rows: [{ email, name, section, designation, role, tier }]
  // Returns counts + a per-row outcome list so the UI can show what happened.
  const addInviteEmployeesBulk = useCallback(async (rows) => {
    const existingByEmail = new Map(
      employees.filter(e => e.email).map(e => [e.email.toLowerCase(), e])
    );
    const acc = [...employees];
    const outcomes = [];

    // One RPC per distinct address, all in flight together — a 60-row import
    // should not be 60 sequential round trips.
    const addresses = [...new Set(
      rows.map(r => (r.email || "").trim().toLowerCase()).filter(e => e.includes("@"))
    )];
    const approvals = new Map(
      await Promise.all(addresses.map(async a => {
        const { approved } = await checkApprovedTeamLogin(supa, a);
        return [a, approved];
      }))
    );

    rows.forEach((row, i) => {
      const email = (row.email || "").trim().toLowerCase();
      const name  = (row.name  || "").trim();
      if (!email || !email.includes("@")) {
        outcomes.push({ line: i + 1, email: row.email, status: "error", reason: "missing or invalid email" });
        return;
      }
      if (!name) {
        outcomes.push({ line: i + 1, email, status: "error", reason: "missing name" });
        return;
      }
      if (existingByEmail.has(email) || isEmailTaken(acc, email)) {
        outcomes.push({ line: i + 1, email, status: "skipped", reason: "email already exists" });
        return;
      }
      // As in addInviteEmployee: only a definite refusal stops the row.
      if (approvals.get(email) === false) {
        outcomes.push({ line: i + 1, email, status: "error", reason: "not an approved Team Mail ID" });
        return;
      }
      const role = ["employee","teamlead","manager"].includes((row.role || "").toLowerCase())
        ? (row.role || "").toLowerCase() : "employee";
      const tierIn = (row.tier || "").trim().toUpperCase();
      const tier = TIERS_CAP.includes(tierIn) ? tierIn : "";
      const id = nextEmpId(acc, role);
      const newEmp = {
        id, email, name,
        section: row.section || "",
        designation: row.designation || "",
        shift: "",
        role,
        initialPassword: true,
        profileFinalized: false,
        annualLeave: 30, usedAnnual: 0,
        sickLeave: 15,  usedSick: 0,
        compOff: 0,
        roster: {}, achievements: [], warnings: [], actions: [],
        training: [], documents: [],
        rating: {},
        tier,
      };
      acc.push(newEmp);
      existingByEmail.set(email, newEmp);
      outcomes.push({ line: i + 1, email, status: "created", id, tier });
    });

    setEmployees(acc);
    return {
      total: rows.length,
      created: outcomes.filter(o => o.status === "created").length,
      skipped: outcomes.filter(o => o.status === "skipped").length,
      errors:  outcomes.filter(o => o.status === "error").length,
      outcomes,
    };
  }, [employees]);

  const addEmployeeAction = useCallback((eid, form) => {
    const item = {
      id: Date.now(), title: form.title, desc: form.desc,
      date: new Date().toISOString().split("T")[0], by: currentUser.name
    };
    const upd = e => {
      if (form.type === "achievement") return { ...e, achievements:[...(e.achievements||[]), item] };
      if (form.type === "warning") return { ...e, warnings:[...(e.warnings||[]), { ...item, severity:"minor" }] };
      return { ...e, actions:[...(e.actions||[]), { ...item, type:form.type }] };
    };
    setEmployees(p => p.map(e => e.id === eid ? upd(e) : e));
    if (viewEmployee?.id === eid) setViewEmployee(p => upd(p));
  }, [currentUser, viewEmployee]);

  const submitLeave = useCallback(form => {
    const id = newRecordId("LR");
    setLeaveRequests(p => [{
      id, empId:currentUser.id, empName:currentUser.name, section:currentUser.section || "",
      type:form.type, startDate:form.startDate, endDate:form.endDate, days:form.days, reason:form.reason,
      status:"pending", appliedOn: new Date().toISOString(),
      tlComment:"", mgrComment:"", tlActionDate:"", mgrActionDate:"", tlName:"", mgrName:""
    }, ...p]);
    const lrMsg = `New leave: ${currentUser.name} - ${form.type} (${form.days}d)`;
    // Team leads review employee requests; a team lead's own request goes
    // straight to the managers.
    let recipients = newRequestRecipients(currentUser.role, employees);
    // Fallback: if the intended approver role has no members, notify any staff
    // so a request is never silently lost.
    if (!recipients.length) {
      recipients = employees.filter(e => e.role === "teamlead" || e.role === "manager").map(e => e.id);
    }
    if (recipients.length) {
      const date = new Date().toISOString();
      setNotifications(p => [
        ...recipients.map(rid => ({ id: nfId(), to:rid, type:"new_request", message: lrMsg, read:false, date })),
        ...p,
      ]);
      recipients.forEach(rid => sendPush(rid, "New Leave Request", lrMsg, "/"));
    } else {
      console.warn("[leave] no teamlead/manager to notify for request", id);
      setSyncError("Leave submitted, but no approver is configured to be notified.");
    }
    // One Slack post per event, outside the per-recipient loop.
    sendSlack(formatLeaveEvent("submitted", {
      empName: currentUser.name, type: form.type,
      startDate: form.startDate, endDate: form.endDate, days: form.days,
    }));
  }, [currentUser, employees]);

  const leaveAction = useCallback((rid, action, comment) => {
    const managerIds = employees.filter(e => e.role === "manager").map(e => e.id);
    const req = leaveRequests.find(r => r.id === rid);
    if (!req) return;
    const now = new Date().toISOString();
    const res = applyLeaveAction(req, currentUser, action, comment, now, managerIds);
    if (!res) return;
    // Pure state update — side effects (notifs/pushes) run once, outside the
    // updater, so a replayed render can't duplicate them.
    setLeaveRequests(prev => prev.map(r => r.id === rid ? res.updated : r));
    if (res.notifs.length) {
      setNotifications(p => [
        ...res.notifs.map(n => ({ id: nfId(), ...n, read:false, date:now })),
        ...p,
      ]);
    }
    res.pushes.forEach(pu => sendPush(pu.to, pu.title, pu.body, "/"));
    // Slack only on the terminal transitions that matter — skip the quiet
    // intermediate tl_approved. One post per event, outside the push loop.
    if (res.updated.status === "approved" || res.updated.status === "rejected") {
      sendSlack(formatLeaveEvent(res.updated.status, res.updated));
    }
  }, [currentUser, employees, leaveRequests]);

  const submitOvertime = useCallback(form => {
    const id = newRecordId("OT");
    setOvertimeRequests(p => [{
      id, empId:currentUser.id, empName:currentUser.name, section:currentUser.section || "",
      workDate:form.workDate, hours:form.hours, reason:form.reason,
      status:"pending", appliedOn: new Date().toISOString(),
      tlComment:"", tlActionDate:"", tlName:"", compOffDays:0
    }, ...p]);
    const msg = `New overtime: ${currentUser.name} - ${form.hours}h on ${form.workDate}`;
    // Overtime stops at the team lead, so only team leads are notified. If
    // there is none configured, fall back to managers so it is never lost.
    let recipients = newOvertimeRecipients(employees);
    if (!recipients.length) {
      recipients = employees.filter(e => e.role === "manager").map(e => e.id);
    }
    if (recipients.length) {
      const date = new Date().toISOString();
      setNotifications(p => [
        ...recipients.map(rid => ({ id: nfId(), to:rid, type:"new_request", message: msg, read:false, date })),
        ...p,
      ]);
      recipients.forEach(rid => sendPush(rid, "New Overtime Request", msg, "/"));
    } else {
      console.warn("[overtime] no teamlead to notify for request", id);
      setSyncError("Overtime submitted, but no approver is configured to be notified.");
    }
    // One Slack post per event, outside the per-recipient loop.
    sendSlack(formatOvertimeEvent("submitted", {
      empName: currentUser.name, hours: form.hours, workDate: form.workDate,
    }));
  }, [currentUser, employees]);

  const overtimeAction = useCallback((rid, action, comment) => {
    const req = overtimeRequests.find(r => r.id === rid);
    if (!req) return;
    const now = new Date().toISOString();
    const res = applyOvertimeAction(req, currentUser, action, comment, now);
    if (!res) return;
    setOvertimeRequests(prev => prev.map(r => r.id === rid ? res.updated : r));
    if (res.notifs.length) {
      setNotifications(p => [
        ...res.notifs.map(n => ({ id: nfId(), ...n, read:false, date:now })),
        ...p,
      ]);
    }
    res.pushes.forEach(pu => sendPush(pu.to, pu.title, pu.body, "/"));
    // One Slack post per event, outside the push loop.
    if (res.updated.status === "approved" || res.updated.status === "rejected") {
      sendSlack(formatOvertimeEvent(res.updated.status, res.updated));
    }
  }, [currentUser, overtimeRequests]);

  // Employee saving their own onboarding draft. sanitizeEmployeeEdit drops
  // anything outside the editable allowlist and refuses once finalized — the
  // database enforces the same rules (guard_employee_profile_lock).
  const saveOwnProfile = useCallback(patch => {
    if (!currentUser) return;
    const clean = sanitizeEmployeeEdit(currentUser, patch);
    if (!Object.keys(clean).length) return;
    setEmployees(p => p.map(e => e.id === currentUser.id ? { ...e, ...clean } : e));
    setCurrentUser(p => ({ ...p, ...clean }));
  }, [currentUser]);

  // Finalize: save the last edits, then flip the lock. One-way for an
  // employee — only a manager can reopen it afterwards.
  const finalizeOwnProfile = useCallback(patch => {
    if (!currentUser) return;
    const clean = sanitizeEmployeeEdit(currentUser, patch || {});
    const next = { ...currentUser, ...clean };
    if (!canFinalizeProfile(currentUser, next)) return;
    const done = { ...clean, profileFinalized: true };
    setEmployees(p => p.map(e => e.id === currentUser.id ? { ...e, ...done } : e));
    setCurrentUser(p => ({ ...p, ...done }));
    setNav("dashboard");
  }, [currentUser]);

  const editRoster = useCallback((eid, mk, day, newCode) => {
    setEmployees(prev => prev.map(e => {
      if (e.id !== eid) return e;
      const r = (e.roster?.[mk] || []).map(d => d.day === day ? { ...d, code:newCode } : d);
      return { ...e, roster:{ ...e.roster, [mk]:r } };
    }));
  }, []);

  const addDoc = useCallback((eid, doc) => {
    const item = { id:Date.now(), ...doc };
    setEmployees(p => p.map(e => e.id === eid ? { ...e, documents:[...(e.documents||[]), item] } : e));
    if (currentUser?.id === eid) setCurrentUser(p => ({ ...p, documents:[...(p.documents||[]), item] }));
    if (viewEmployee?.id === eid) setViewEmployee(p => ({ ...p, documents:[...(p.documents||[]), item] }));
  }, [currentUser, viewEmployee]);

  const delDoc = useCallback((eid, did) => {
    setEmployees(p => p.map(e => e.id === eid ? { ...e, documents:(e.documents||[]).filter(d => d.id !== did) } : e));
    if (currentUser?.id === eid) setCurrentUser(p => ({ ...p, documents:(p.documents||[]).filter(d => d.id !== did) }));
    if (viewEmployee?.id === eid) setViewEmployee(p => ({ ...p, documents:(p.documents||[]).filter(d => d.id !== did) }));
  }, [currentUser, viewEmployee]);

  // ---------------------------------------------------------------------
  // Direct saves. The change goes to the database first; the screen is
  // updated from the result. A refusal leaves the screen as it was and is
  // reported with its cause (failSync), instead of showing a change that was
  // never stored.
  // ---------------------------------------------------------------------

  // Keep the notifications diff baseline in step with a change that has
  // ALREADY been stored, so the remaining compare-and-push effect does not
  // send it a second time. The same change is applied to the baseline rather
  // than replacing it: replacing it would also mark as stored any
  // notification another handler added a moment ago and has not sent yet.
  const notifsStored = useCallback(change => {
    prevNotificationsRef.current = change(prevNotificationsRef.current);
    setNotifications(change);
  }, []);

  const addAnn = useCallback(async a => {
    if (!supa) { setSyncError("Backend unavailable — the announcement was not posted"); return { ok: false }; }
    const now = new Date().toISOString();
    const newAnn = {
      id: newRecordId("ANN"), title:a.title, message:a.message, priority:a.priority,
      pinned:a.pinned || false, date:now,
      by:currentUser.name, target:a.target || "all"
    };
    const saved = await supa.from("announcements").insert(annToDb(newAnn));
    if (saved.error) {
      failSync("Couldn't post the announcement", "announcements", saved.error);
      return { ok: false };
    }
    setAnnouncements(p => [newAnn, ...p]);

    // Notify all targeted employees. The announcement itself is stored by
    // now, so a failure here is reported but does not undo it.
    const targets = a.target === "all"
      ? employees.map(e => e.id)
      : employees.filter(e => e.section === a.target).map(e => e.id);
    if (!targets.length) return { ok: true };
    const notes = targets.map(eid => ({
      id: nfId(), to:eid, type:"announcement", message:`${a.title}`, read:false, date:now, annId:newAnn.id
    }));
    const told = await supa.from("notifications").insert(notes.map(nfToDb));
    if (told.error) {
      failSync("Announcement posted, but the team could not be notified", "notifications", told.error);
      return { ok: true };
    }
    notifsStored(p => [...notes, ...p]);
    return { ok: true };
  }, [currentUser, employees, failSync, notifsStored]);

  const delAnn = useCallback(async id => {
    if (!supa) { setSyncError("Backend unavailable — the announcement was not deleted"); return { ok: false }; }
    // .select() asks for the deleted row back. A DELETE that RLS filters out
    // is not an error to Postgres, it simply removes nothing; no row returned
    // is how a refusal is told apart from a success.
    const res = await supa.from("announcements").delete().eq("id", id).select("id");
    if (res.error || !res.data || !res.data.length) {
      failSync("Couldn't delete the announcement", "announcements",
        res.error || { code: "NOT_SAVED", message: `announcements ${id}: the delete was refused or the row no longer exists` });
      return { ok: false };
    }
    setAnnouncements(p => p.filter(a => a.id !== id));
    return { ok: true };
  }, [failSync]);

  const markNotifRead = useCallback(async nid => {
    if (!supa) return;
    const res = await supa.from("notifications").update({ read: true }).eq("id", nid).select("id");
    if (res.error || !res.data || !res.data.length) {
      failSync("Couldn't mark the notification as read", "notifications",
        res.error || { code: "NOT_SAVED", message: `notifications ${nid}: the update was refused or the row no longer exists` });
      return;
    }
    notifsStored(p => p.map(n => n.id === nid ? { ...n, read:true } : n));
  }, [failSync, notifsStored]);

  const markAllRead = useCallback(async () => {
    if (!currentUser || !supa) return;
    const me = currentUser.id;
    const res = await supa.from("notifications").update({ read: true }).eq("to_user", me).eq("read", false);
    if (res.error) {
      failSync("Couldn't mark notifications as read", "notifications", res.error);
      return;
    }
    notifsStored(p => p.map(n => n.to === me ? { ...n, read:true } : n));
  }, [currentUser, failSync, notifsStored]);

  const mn = currentUser ? notifications.filter(n => n.to === currentUser.id && !n.read) : [];
  const myNotifs = currentUser ? notifications.filter(n => n.to === currentUser.id) : [];
  const pc = currentUser
    ? (currentUser.role === "teamlead" ? leaveRequests.filter(r => r.status === "pending").length
      : currentUser.role === "manager" ? leaveRequests.filter(r => r.status === "tl_approved").length : 0)
    : 0;

  // PASSWORD RECOVERY — rendered ahead of the login page and the dashboard
  // alike. Supabase has a live session at this point (the emailed token
  // established one), so this must come first or the user would land in the
  // portal with the reset abandoned half-way.
  if (recovery) return (
    <ResetPassword
      email={recovery.email}
      onSubmit={submitReset}
      onCancel={cancelReset}
    />
  );

  // BOOTING — the stored session is still being checked, or its data is still
  // loading. Anything rendered here is rendered INSTEAD of the sign-in form,
  // which is the point: showing "Sign In" to somebody who is already signed in
  // is what made a slow load look like a broken app.
  if (booting) return (
    <div style={{
      minHeight:"100vh", display:"flex", flexDirection:"column", alignItems:"center",
      justifyContent:"center", background:theme.bg, gap:18
    }}>
      <Logo size={150} w={true} />
      <p role="status" aria-live="polite" style={{ color:theme.ts, fontSize:13 }}>
        Loading your portal…
      </p>
    </div>
  );

  // BOOT FAILED — the session is valid but the data would not load. Blocking,
  // because there is nothing behind it to show; but it keeps the session and
  // offers a retry rather than dumping the user back at a sign-in form that
  // cannot fix a server-side fault.
  if (bootError && !currentUser) return (
    <div style={{
      minHeight:"100vh", display:"flex", flexDirection:"column", alignItems:"center",
      justifyContent:"center", background:theme.bg, padding:24, textAlign:"center"
    }}>
      <Logo size={150} w={true} />
      <div role="alert" style={{
        maxWidth:440, marginTop:24, background:"rgba(239,68,68,0.08)",
        border:"1px solid rgba(239,68,68,0.28)", borderRadius:14, padding:"16px 18px",
        color:"#fecaca", fontSize:13, lineHeight:1.65
      }}>{bootError}</div>
      <div style={{ display:"flex", gap:10, marginTop:20 }}>
        <Bt onClick={retryBoot} disabled={bootRetrying}>
          {bootRetrying ? "Retrying…" : "Try again"}
        </Bt>
        <Bt onClick={logout} outline={true}>Sign out</Bt>
      </div>
    </div>
  );

  // LOGIN PAGE
  if (!currentUser) return (
    <LoginPage
      loginId={loginId}
      loginPassword={loginPassword}
      loginError={loginError}
      loginSubmitting={loginSubmitting}
      setLoginId={setLoginId}
      setLoginPassword={setLoginPassword}
      login={login}
      onRequestReset={requestReset}
    />
  );

  const iM = currentUser.role !== "employee";
  const iMgr = currentUser.role === "manager";
  const isTL = currentUser.role === "teamlead";
  // Manager doesn't see the raw Working Hours roster — that's a TL concern.
  const ni = navItemsForRole(currentUser.role);

  // Save an employee's rating (TL or MGR); salary tier editable by MGR only
  const saveRating = (empId, patch) => {
    const apply = e => {
      const prev = e.rating || {};
      const next = { ...prev, ...patch, updatedAt: new Date().toISOString(), updatedBy: currentUser.name };
      // A non-manager's patch must not touch the salary tier at all — not even
      // to erase it. Deleting the key here would wipe a manager-set tier every
      // time a team lead saves an unrelated star rating, since PerfEditor's
      // local state always carries the existing tier value along in `patch`.
      // Restoring the pre-existing value (rather than deleting the key)
      // preserves it regardless of what the disallowed patch contained.
      if (!canSetRatingTier(currentUser)) next.tier = prev.tier;
      return { ...e, rating: next };
    };
    setEmployees(p => p.map(e => e.id === empId ? apply(e) : e));
    if (viewEmployee?.id === empId) setViewEmployee(p => apply(p));
  };
  const rb = currentUser.role === "employee"
    ? { l:"Employee", c:theme.gn }
    : currentUser.role === "teamlead"
      ? { l:"Team Leader", c:theme.yl }
      : { l:"Manager", c:theme.pu };

  // Force a password change on first login before anything else is reachable.
  // Enforced at render (not by scattered nav checks) so no route bypasses it.
  if (currentUser.initialPassword) {
    return <ChPw onCh={changePassword} forced={true} onOut={logout} user={currentUser} />;
  }

  // First login with a password already set: send the user through profile
  // setup before the dashboard. Rendered at the same level as the password
  // gate so no route can bypass it. "Skip for now" defers it for this session
  // only — nothing about the skip is persisted.
  if (needsOnboarding(currentUser) && !onboardingSkipped && nav !== "changepw") {
    return (
      <Onboarding
        emp={currentUser}
        onSave={saveOwnProfile}
        onFinalize={finalizeOwnProfile}
        onSkip={() => setOnboardingSkipped(true)}
      />
    );
  }

  if (nav === "changepw") {
    return <ChPw onCh={changePassword} forced={currentUser.initialPassword} onOut={logout} user={currentUser} />;
  }

  return (
    <div style={{ display:"flex", minHeight:"100vh", background:theme.bg }}>
      {/* SIDEBAR */}
      {isMobile && sidebarOpen && (
        <div onClick={() => setSidebarOpen(false)} aria-hidden="true" style={{
          position:"fixed", inset:0, background:"rgba(0,0,0,0.55)", zIndex:40
        }} />
      )}
      <nav aria-label="Main navigation" style={isMobile ? {
        position:"fixed", top:0, bottom:0, left:0, zIndex:50, width:260, maxWidth:"82vw",
        transform: sidebarOpen ? "translateX(0)" : "translateX(-100%)",
        visibility: sidebarOpen ? "visible" : "hidden",
        transition:"transform 0.25s ease, visibility 0.25s",
        background:"rgb(13,31,48)", borderRight:`1px solid ${theme.bd}`,
        display:"flex", flexDirection:"column", overflow:"hidden"
      } : {
        width: sidebarOpen ? 230 : 56, transition:"width 0.3s",
        background:"rgba(13,31,48,0.95)", borderRight:`1px solid ${theme.bd}`,
        display:"flex", flexDirection:"column", overflow:"hidden", flexShrink:0
      }}>
        <div style={{
          padding: sidebarOpen ? "16px 14px" : "16px 8px", borderBottom:`1px solid ${theme.bd}`,
          display:"flex", alignItems:"center", gap:10,
          justifyContent: sidebarOpen ? "flex-start" : "center"
        }}>
          {sidebarOpen
            ? <Logo size={110} w={true} />
            : <div style={{
                width:30, height:30, borderRadius:8, background:theme.ga,
                display:"flex", alignItems:"center", justifyContent:"center",
                fontSize:10, fontWeight:900, color:"#fff"
              }}>AS</div>
          }
        </div>
        <div style={{ flex:1, padding:"10px 6px", overflowY:"auto" }}>
          {ni.map(it => {
            const isA = nav === it.key;
            const bd2 = it.key === "approvals" && pc > 0;
            return (
              <button type="button" key={it.key} aria-current={isA ? "page" : undefined}
                title={sidebarOpen ? undefined : it.label} aria-label={it.label}
                onClick={() => {
                  setNav(it.key); setViewEmployee(null); setShowNotif(false);
                  if (isMobile) setSidebarOpen(false);
                }}
                style={{
                  width:"100%", border:"none", fontFamily:"inherit", textAlign:"left", minHeight:40,
                  display:"flex", alignItems:"center", gap:8,
                  padding: sidebarOpen ? "9px 12px" : "9px 0",
                  justifyContent: sidebarOpen ? "flex-start" : "center",
                  borderRadius:10, marginBottom:2, cursor:"pointer",
                  background: isA ? "rgba(232,112,42,0.12)" : "transparent",
                  color: isA ? theme.or : theme.td, fontSize:13, position:"relative"
                }}>
                <Ic name={it.icon} size={16} />
                {sidebarOpen && <span style={{ fontWeight: isA ? 700 : 400, fontSize:12 }}>{it.label}</span>}
                {bd2 && <span style={{
                  position:"absolute", top:3, right: sidebarOpen ? 8 : 0,
                  width:16, height:16, borderRadius:"50%",
                  background:theme.rd, color:"#fff", fontSize:8, fontWeight:800,
                  display:"flex", alignItems:"center", justifyContent:"center"
                }}>{pc}</span>}
              </button>
            );
          })}
        </div>
        <div style={{
          padding: sidebarOpen ? "12px 14px" : "12px 6px", borderTop:`1px solid ${theme.bd}`,
          display:"flex", alignItems:"center", gap:8,
          justifyContent: sidebarOpen ? "flex-start" : "center"
        }}>
          <div aria-label={`Avatar for ${currentUser.name}`} role="img" style={{
            width:30, height:30, borderRadius:10, background:theme.gp,
            display:"flex", alignItems:"center", justifyContent:"center",
            fontSize:11, fontWeight:800, color:"#fff"
          }}>{currentUser.name.split(" ").map(n => n[0]).join("").slice(0,2)}</div>
          {sidebarOpen && (
            <div style={{ flex:1, minWidth:0 }}>
              <div style={{ color:theme.tx, fontSize:11, fontWeight:600, overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap" }}>{currentUser.name}</div>
              <div style={{ fontSize:9, color:rb.c, fontWeight:700 }}>{rb.l}</div>
            </div>
          )}
        </div>
      </nav>

      {/* MAIN */}
      <main style={{ flex:1, display:"flex", flexDirection:"column", minWidth:0 }}>
        <div style={{
          height:52, background:"rgba(13,31,48,0.9)",
          borderBottom:`1px solid ${theme.bd}`,
          display:"flex", alignItems:"center", justifyContent:"space-between",
          padding: isMobile ? "0 12px" : "0 20px", gap:8,
          position:"sticky", top:0, zIndex:10
        }}>
          <div style={{ display:"flex", alignItems:"center", gap:12 }}>
            <button type="button" onClick={() => setSidebarOpen(!sidebarOpen)}
              aria-label={sidebarOpen ? "Close menu" : "Open menu"} aria-expanded={sidebarOpen}
              style={{
                background:"none", border:"none", color:theme.ts, cursor:"pointer", fontSize:18,
                width:44, height:44, marginLeft:-12, flexShrink:0,
                display:"flex", alignItems:"center", justifyContent:"center"
              }}><Ic name="menu" size={18} /></button>
            <h1 style={{ color:theme.tx, fontSize:16, fontWeight:700, margin:0 }}>
              {viewEmployee ? viewEmployee.name : (ni.find(n => n.key === nav)?.label || "")}
            </h1>
          </div>
          <div style={{ display:"flex", alignItems:"center", gap:10, position:"relative" }}>
            <button type="button" onClick={() => setShowNotif(!showNotif)}
              aria-label={mn.length > 0 ? `Notifications, ${mn.length} unread` : "Notifications"}
              aria-expanded={showNotif}
              style={{
                position:"relative", cursor:"pointer", background:"none", border:"none", color:"inherit",
                width:44, height:44, flexShrink:0,
                display:"flex", alignItems:"center", justifyContent:"center"
              }}>
              <Ic name="bell" size={18} />
              {mn.length > 0 && (
                <span style={{
                  position:"absolute", top:-2, right:-4, width:16, height:16, borderRadius:"50%",
                  background:theme.rd, color:"#fff", fontSize:9, fontWeight:800,
                  display:"flex", alignItems:"center", justifyContent:"center"
                }}>{mn.length}</span>
              )}
            </button>
            {showNotif && (
              <NotifPanel
                notifs={myNotifs}
                currentUser={currentUser}
                onMarkRead={markNotifRead}
                onMarkAll={markAllRead}
                onGoTo={(key) => { setNav(key); setViewEmployee(null); setShowNotif(false); }}
              />
            )}
            {/* The role is already shown under the name in the menu; on a phone
                the header has no room to repeat it. */}
            {!isMobile && <Bd text={rb.l} color={rb.c} />}
            <button onClick={logout} style={{
              background:theme.card, border:`1px solid ${theme.bd}`, borderRadius:8,
              color:theme.ts, padding:"5px 12px", fontSize:11, cursor:"pointer", fontWeight:600
            }}>Logout</button>
          </div>
        </div>

        <div style={{
          flex:1, padding: isMobile ? 14 : 20, overflowY:"auto", minWidth:0,
          background:"radial-gradient(ellipse at 50% 0%,rgba(21,66,95,0.08) 0%,transparent 50%)"
        }}>
          {viewEmployee ? (
            <div className="fade-in">
              <Bt onClick={() => setViewEmployee(null)} outline={true} small={true}><Ic name="arrow-left" size={13} />Back</Bt>
              <div style={{ marginTop:12 }}>
                <Prof emp={viewEmployee} actor={currentUser} canEdit={iM} isStaff={iM} isMgr={iMgr} onSave={saveProfile} onAdd={addEmployeeAction} onAddDoc={addDoc} onDelDoc={delDoc}
                  onSendReset={sendResetFor} onSetEmploymentStatus={setEmploymentStatus} />
              </div>
            </div>
          ) : (
            <div className="fade-in" key={nav}>
              {nav === "dashboard" && (iM
                ? <MDash user={currentUser} employees={employees} leaveRequests={leaveRequests} announcements={announcements} pc={pc} onGoTo={setNav} />
                : <EDash user={currentUser} announcements={announcements} onGoTo={setNav} />)}
              {nav === "profile" && <Prof emp={currentUser} actor={currentUser} canEdit={iM || !currentUser.profileFinalized} isStaff={iM} isMgr={iMgr} onSave={saveProfile} onAdd={addEmployeeAction} onAddDoc={addDoc} onDelDoc={delDoc} />}
              {nav === "team" && <Team employees={employees} onSel={setViewEmployee} isMgr={iMgr} isTL={isTL} onInvite={addInviteEmployee} onBulkInvite={addInviteEmployeesBulk} onApproveLogin={iMgr ? approveLogin : null} />}
              {nav === "performance" && iM && <Perf employees={employees} onSel={setViewEmployee} isMgr={iMgr} onSave={saveRating} />}
              {nav === "leave" && <LvPg user={currentUser} leaveRequests={leaveRequests} onSub={submitLeave} onAct={leaveAction} />}
              {nav === "overtime" && <OtPg user={currentUser} overtimeRequests={overtimeRequests} leaveRequests={leaveRequests} onSub={submitOvertime} onAct={overtimeAction} />}
              {nav === "approvals" && <ApPg user={currentUser} leaveRequests={leaveRequests} onAct={leaveAction} />}
              {nav === "calendar" && <LeaveCalendar leaveRequests={leaveRequests} />}
              {nav === "attendance" && !iMgr && (iM
                ? <AttPg employees={employees} selectedMonth={selectedMonth} setSelectedMonth={setSelectedMonth} onEditRoster={editRoster} canEdit={iM} />
                : <MyAtt emp={currentUser} selectedMonth={selectedMonth} setSelectedMonth={setSelectedMonth} />)}
              {nav === "training" && (iM ? <TrMgmt employees={employees} /> : <MyTr emp={currentUser} />)}
              {nav === "documents" && (iM ? <DocsMgmt employees={employees} onSel={setViewEmployee} /> : <MyDocs emp={currentUser} onAdd={addDoc} onDel={delDoc} />)}
              {nav === "announcements" && <AnnPg user={currentUser} announcements={announcements} onAdd={addAnn} onDel={delAnn} />}
              {nav === "audit" && canViewAuditLog(currentUser) && (
                <AuditPage
                  entries={auditEntries}
                  employees={employees}
                  loading={auditLoading}
                  error={auditError}
                  onReload={loadAudit}
                />
              )}
            </div>
          )}
        </div>
      </main>

      {loadNotice && (
        <div role="status" aria-live="polite" style={{
          position:"fixed", bottom:syncError ? 74 : 20, left:"50%", transform:"translateX(-50%)", zIndex:99,
          background:"rgba(10,25,40,0.96)", border:`1px solid ${theme.bl}`,
          color:theme.ts, padding:"10px 16px", borderRadius:12, fontSize:12,
          display:"flex", gap:10, alignItems:"center", maxWidth:"90vw",
          boxShadow:"0 8px 30px rgba(0,0,0,0.5)"
        }}>
          <Ic name="alert" size={12} style={{ marginRight:6 }} />{loadNotice}
          <button onClick={() => setLoadNotice("")} aria-label="Dismiss" style={{
            background:"none", border:"none", color:theme.ts, cursor:"pointer", fontSize:14, fontWeight:700
          }}><Ic name="x" size={14} /></button>
        </div>
      )}

      {syncError && (
        <div role="alert" style={{
          position:"fixed", bottom:20, left:"50%", transform:"translateX(-50%)", zIndex:100,
          background:"rgba(30,10,10,0.95)", border:"1px solid rgba(239,68,68,0.5)",
          color:"#fecaca", padding:"10px 16px", borderRadius:12, fontSize:12,
          display:"flex", gap:10, alignItems:"center", boxShadow:"0 8px 30px rgba(0,0,0,0.5)"
        }}>
          <Ic name="alert" size={12} style={{ marginRight:6 }} />{syncError} — your last change may not be saved. Check your connection.
          <button onClick={() => setSyncError("")} aria-label="Dismiss" style={{
            background:"none", border:"none", color:"#fecaca", cursor:"pointer", fontSize:14, fontWeight:700
          }}><Ic name="x" size={14} /></button>
        </div>
      )}
    </div>
  );
}


/* ============================================================
   RENDER
   ============================================================ */

const reactRootEl = document.getElementById("root");
if (reactRootEl) {
  const root = ReactDOM.createRoot(reactRootEl);
  root.render(
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  );
}

// Register service worker for PWA install capability
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("sw.js").catch((e) => { console.warn("[sw] registration failed:", e); });
  });
}


