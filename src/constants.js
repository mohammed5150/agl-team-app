export const SECTIONS = ["AGL 12hrs", "AGL 8hrs", "Helpdesk", "Systems", "High Masts"];

// Performance bands from the manpower salary standardisation exercise
// (final, 14-Jul-2026). Grade titles and descriptions only — no salary or
// invoice figures are carried into the app.
const BANDS = [
  { key: "A", grade: "AGL Supervisor / Expert", desc: "Expert / lead material",   color: "#a78bfa" },
  { key: "B", grade: "Senior AGL Technician",   desc: "Proficient — independent", color: "#38bdf8" },
  { key: "C", grade: "AGL Technician",          desc: "Competent — routine duties", color: "#10b981" },
  { key: "D", grade: "FMV Driver (dedicated)",  desc: "Dedicated — full movement-area permit", color: "#f5a623" },
  { key: "E", grade: "Helper",                  desc: "Below requirement",        color: "#94a3b8" }
];
export const BAND_BY_KEY = Object.fromEntries(BANDS.map(b => [b.key, b]));

// Airports covered by the AGL maintenance contract.
export const AIRPORTS = ["ZIA", "AAN", "AZI", "XSB", "ZDY"];
export const LEAVE_TYPES = ["Annual Leave", "Sick Leave", "Comp-Off", "Emergency Leave", "Unpaid Leave"];
export const STATUS_COLORS = { pending: "#f59e0b", tl_approved: "#38bdf8", approved: "#10b981", rejected: "#ef4444", withdrawn: "#94a3b8" };
export const STATUS_LABELS = { pending: "Pending TL", tl_approved: "Pending MGR", approved: "Approved", rejected: "Rejected", withdrawn: "Withdrawn" };
// Overtime is team-lead-terminal, so "pending" means pending TL and there is
// no manager stage. Colours are shared with leave.
export const OT_STATUS_LABELS = { pending: "Pending TL", approved: "Approved", rejected: "Rejected", withdrawn: "Withdrawn" };
export const MONTHS = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
// Months (0-based) for which roster/attendance data exists and pills are shown.
// Keep the selectable month within this range so the page never opens on a
// month with no pill and no data.
export const ATT_MONTHS = [0,1,2,3,4,5];
export const ATT_YEAR = new Date().getFullYear();
export function defaultAttMonth() {
  const m = new Date().getMonth();
  return ATT_MONTHS.includes(m) ? m : ATT_MONTHS[ATT_MONTHS.length - 1];
}
export const SHIFT_HOURS = {
  "AGL 12hrs": { M:12, N:12 },
  "AGL 8hrs": { M:8 },
  "Helpdesk": { M:12, N:12 },
  "Systems": { M:12, N:12 },
  "High Masts": { M:8 }
};

export const DOC_TYPES = [
  { key:"passport", label:"Passport", icon:"book" },
  { key:"visa", label:"UAE Visa", icon:"file-text" },
  { key:"eid", label:"Emirates ID", icon:"id-card" },
  { key:"license", label:"Driving Licence", icon:"car" },
  { key:"medical", label:"Medical Fitness", icon:"cross" },
  { key:"airport", label:"Airport Pass", icon:"plane" },
  { key:"other", label:"Other", icon:"file" }
];

export const ANN_PRIORITIES = [
  { key:"info", label:"Info", color:"#38bdf8" },
  { key:"important", label:"Important", color:"#f59e0b" },
  { key:"urgent", label:"Urgent", color:"#ef4444" }
];

export const theme = {
  bg:"#0b1a2b", card:"rgba(255,255,255,0.04)", cs:"#111f30",
  ch:"rgba(255,255,255,0.07)", bd:"rgba(255,255,255,0.08)", bl:"rgba(255,255,255,0.12)",
  pet:"#15425f", pl:"#1a5a80", or:"#e8702a", ol:"#f5923e", yl:"#f5a623",
  // td was #64748b: 3.5 to 3.7:1 on the page, card and sidebar backgrounds,
  // below the 4.5:1 that small text needs. #8593a6 measures 5.3 to 5.6:1 on
  // the same three and still sits below ts in the hierarchy.
  tx:"#f0f4f8", ts:"#94a3b8", td:"#8593a6",
  gn:"#10b981", rd:"#ef4444", bu:"#38bdf8", pu:"#a78bfa", cy:"#22d3ee",
  gp:"linear-gradient(135deg,#15425f,#1a5a80)",
  ga:"linear-gradient(135deg,#e8702a,#f5923e)"
};
