// The class names of docs/entities-mockup.html (its CLS map), with a dark
// variant for the app's dark theme.

export interface NameStyles {
  TH: string;
  TH_GROUP_C: string;
  TH_GROUP_R: string;
  TH_SORT: string;
  HEAD_ROW: string;
  ROW: string;
  CURSOR: string;
  NAME_BTN: string;
  MAIN_BTN: string;
  LINK: string;
  ART_LINK: string;
  META: string;
  CELL: string;
  NUM: string;
  H3: string;
  BTN: string;
  PRIMARY: string;
  PILL: string;
  PILL_ON: string;
  TEXT_BTN: string;
  SEG: string;
  SEG_ON: string;
  SEG_OFF: string;
  SEG_BAR: string;
  SEARCH: string;
  STICKY: string;
  CARD: string;
  BULK: string;
  BULK_BTN: string;
  BULK_COUNT: string;
  TEXT: string;
  MUTED: string;
  STRONG: string;
  ACCENT: string;
  WARN: string;
  PANEL: string;
  DIALOG: string;
  FOOTER: string;
  TOAST: string;
  EMPTY: string;
}

const TH_BASE = "text-xs font-semibold uppercase tracking-wider whitespace-nowrap";
const PANEL_BASE = "relative w-full max-w-md h-full overflow-y-auto border-l p-5";

const LIGHT: NameStyles = {
  TH: `px-4 py-3 text-left ${TH_BASE} text-gray-500`,
  TH_GROUP_C: `px-4 pt-3 pb-0 text-center ${TH_BASE} text-gray-500`,
  TH_GROUP_R: `px-4 pt-3 pb-0 text-right ${TH_BASE} text-gray-500`,
  TH_SORT: `px-4 pt-1 pb-3 text-right ${TH_BASE} text-gray-500`,
  HEAD_ROW: "bg-gray-50/80 border-b border-gray-200",
  ROW: "odd:bg-white even:bg-gray-50/50 border-b border-gray-100 cursor-pointer focus:outline-none",
  CURSOR: "ring-2 ring-inset ring-blue-500",
  NAME_BTN: "text-sm font-medium text-left hover:underline text-gray-900 hover:text-blue-600",
  MAIN_BTN: "text-sm font-semibold text-left hover:underline text-gray-900 hover:text-blue-600",
  LINK: "block truncate text-sm hover:underline text-gray-900 hover:text-blue-600",
  ART_LINK: "text-sm hover:underline text-gray-900 hover:text-blue-600",
  META: "text-xs text-gray-400",
  CELL: "px-4 py-2.5",
  NUM: "text-right text-sm tabular-nums text-gray-900",
  H3: "text-sm font-semibold mb-2 text-gray-800",
  BTN: "px-3 py-2 text-sm font-medium border rounded-lg bg-white hover:bg-gray-50 border-gray-200 text-gray-700 shadow-sm",
  PRIMARY: "px-3 py-2 text-sm font-medium border rounded-lg bg-blue-600 border-blue-600 text-white hover:bg-blue-700",
  PILL: "rounded-full border px-2.5 py-0.5 text-xs border-gray-300 text-gray-600 hover:border-blue-500 hover:text-blue-600",
  PILL_ON: "rounded-full border px-2.5 py-0.5 text-xs bg-blue-600 border-blue-600 text-white",
  TEXT_BTN: "ml-2 font-medium text-blue-600 hover:underline",
  SEG: "px-4 py-2 text-sm font-medium rounded-lg transition-colors",
  SEG_ON: "bg-white text-gray-900 shadow-sm",
  SEG_OFF: "text-gray-500 hover:text-gray-700",
  SEG_BAR: "inline-flex gap-1 p-1 rounded-xl bg-gray-100",
  SEARCH: "w-72 px-3 py-2 text-sm border rounded-lg focus:outline-none bg-gray-100 border-gray-200 text-gray-900 placeholder-gray-400 focus:border-blue-500 focus:ring-1 focus:ring-blue-500/20",
  STICKY: "sticky top-0 z-20 bg-gray-50 pt-2",
  CARD: "rounded-xl overflow-hidden shadow-sm bg-white",
  BULK: "h-full flex items-center gap-3 px-4 rounded-xl border bg-white border-gray-100 shadow-sm",
  BULK_BTN: "text-xs px-3 py-1.5 rounded-lg font-medium bg-gray-100 hover:bg-gray-200 text-gray-700",
  BULK_COUNT: "text-sm font-medium text-gray-700",
  TEXT: "text-gray-700",
  MUTED: "text-gray-500",
  STRONG: "text-gray-900",
  ACCENT: "text-blue-600",
  WARN: "text-amber-700",
  PANEL: `${PANEL_BASE} bg-white border-gray-200 text-gray-900`,
  DIALOG: "relative w-full max-w-md rounded-xl bg-white p-5 shadow-lg",
  FOOTER: "sticky -bottom-5 -mx-5 mt-6 border-t px-5 py-4 bg-white border-gray-200",
  TOAST: "border rounded-xl shadow-lg px-4 py-3 bg-emerald-50 border-emerald-200 text-emerald-800",
  EMPTY: "rounded-xl shadow-sm bg-white px-4 py-3 text-sm text-gray-700",
};

const DARK: NameStyles = {
  ...LIGHT,
  TH: `px-4 py-3 text-left ${TH_BASE} text-slate-400`,
  TH_GROUP_C: `px-4 pt-3 pb-0 text-center ${TH_BASE} text-slate-400`,
  TH_GROUP_R: `px-4 pt-3 pb-0 text-right ${TH_BASE} text-slate-400`,
  TH_SORT: `px-4 pt-1 pb-3 text-right ${TH_BASE} text-slate-400`,
  HEAD_ROW: "bg-slate-900/80 border-b border-slate-800",
  ROW: "odd:bg-slate-900 even:bg-slate-900/60 border-b border-slate-800 cursor-pointer focus:outline-none",
  NAME_BTN: "text-sm font-medium text-left hover:underline text-slate-100 hover:text-blue-400",
  MAIN_BTN: "text-sm font-semibold text-left hover:underline text-slate-100 hover:text-blue-400",
  LINK: "block truncate text-sm hover:underline text-slate-100 hover:text-blue-400",
  ART_LINK: "text-sm hover:underline text-slate-100 hover:text-blue-400",
  META: "text-xs text-slate-500",
  NUM: "text-right text-sm tabular-nums text-slate-100",
  H3: "text-sm font-semibold mb-2 text-slate-200",
  BTN: "px-3 py-2 text-sm font-medium border rounded-lg bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-200",
  PILL: "rounded-full border px-2.5 py-0.5 text-xs border-slate-600 text-slate-300 hover:border-blue-400 hover:text-blue-400",
  TEXT_BTN: "ml-2 font-medium text-blue-400 hover:underline",
  SEG_ON: "bg-slate-700 text-slate-100",
  SEG_OFF: "text-slate-400 hover:text-slate-200",
  SEG_BAR: "inline-flex gap-1 p-1 rounded-xl bg-slate-900 border border-slate-800",
  SEARCH: "w-72 px-3 py-2 text-sm border rounded-lg focus:outline-none bg-slate-800 border-slate-700 text-slate-100 placeholder-slate-500 focus:border-blue-500 focus:ring-1 focus:ring-blue-500/20",
  STICKY: "sticky top-0 z-20 bg-slate-950 pt-2",
  CARD: "rounded-xl overflow-hidden border border-slate-800 bg-slate-900",
  BULK: "h-full flex items-center gap-3 px-4 rounded-xl border bg-slate-900 border-slate-800",
  BULK_BTN: "text-xs px-3 py-1.5 rounded-lg font-medium bg-slate-800 hover:bg-slate-700 text-slate-200",
  BULK_COUNT: "text-sm font-medium text-slate-200",
  TEXT: "text-slate-300",
  MUTED: "text-slate-400",
  STRONG: "text-slate-100",
  ACCENT: "text-blue-400",
  WARN: "text-amber-400",
  PANEL: `${PANEL_BASE} bg-slate-900 border-slate-800 text-slate-100`,
  DIALOG: "relative w-full max-w-md rounded-xl bg-slate-900 border border-slate-800 p-5 shadow-lg",
  FOOTER: "sticky -bottom-5 -mx-5 mt-6 border-t px-5 py-4 bg-slate-900 border-slate-800",
  TOAST: "border rounded-xl shadow-lg px-4 py-3 bg-emerald-950 border-emerald-800 text-emerald-200",
  EMPTY: "rounded-xl border border-slate-800 bg-slate-900 px-4 py-3 text-sm text-slate-300",
};

export function nameStyles(dark: boolean): NameStyles {
  if (dark) return DARK;
  return LIGHT;
}
