"use client";

import { useMemo, useState } from "react";
import type { FeedDay, FeedState, FeedStatus, FeedStatusReport } from "@/lib/server/feed-status";
import { useFeedStatus } from "@/hooks/useFeedStatus";
import { useFeedRepair, type RepairNotice, type RepairRequest } from "@/hooks/useFeedRepair";
import { useIsAdmin } from "@/components/AdminContext";
import RepairRow from "./RepairRow";
import AiEmptyState from "../AiEmptyState";
import type { Scope } from "@/lib/ai/scope";
import {
  STALE_RUN_MS, STATE_LABEL, STATE_ORDER, ageLabel, countByState, dayMark, dayTitle, emptyMessage, needsAction, nextSort, readPercent,
  needsNewAddress, reasonLine, showsRepair, visibleFeeds, type Sort, type SortKey, type StateFilter,
} from "./status-logic";

export interface StatusTabProps {
  scope: Scope;
  dark: boolean;
  searchQuery: string;
  /** The tab reloads each time this changes (after each collection run). */
  dataVersion: string | null;
}

const DOT: Record<FeedState, string> = {
  broken: "bg-red-500",
  silent: "bg-red-500",
  failing: "bg-amber-500",
  unchecked: "bg-gray-400",
  quiet: "bg-gray-400",
  off: "bg-gray-400",
  ok: "bg-emerald-500",
};

function muted(dark: boolean): string {
  return dark ? "text-slate-400" : "text-gray-500";
}

function Message({ dark, children }: { dark: boolean; children: React.ReactNode }) {
  return <div className={`px-6 py-20 text-center text-sm ${muted(dark)}`}>{children}</div>;
}

function RunLine({ report, dark }: { report: FeedStatusReport; dark: boolean }) {
  const warn = dark ? "text-amber-400" : "text-amber-700";
  if (report.lastRunAt === null) {
    return <p className={`text-sm ${warn}`}>No collection run has recorded fetch results yet. Statuses show after the next run.</p>;
  }
  const age = Date.parse(report.now) - Date.parse(report.lastRunAt);
  const in7d = report.feeds.reduce((sum, f) => sum + f.in7d, 0);
  const read = report.feeds.reduce((sum, f) => sum + f.read30d, 0);
  return (
    <p className={`text-sm ${age > STALE_RUN_MS ? warn : muted(dark)}`}>
      Last collection run {ageLabel(report.lastRunAt, report.now)}.
      {age > STALE_RUN_MS && " No run since then: statuses are as of that run."}
      {` ${report.feeds.length} feeds. ${in7d.toLocaleString("en-US")} new articles in 7 days. ${read.toLocaleString("en-US")} read in 30 days.`}
    </p>
  );
}

function StateChips({ counts, filter, onFilter, dark }: { counts: Record<StateFilter, number>; filter: StateFilter; onFilter: (f: StateFilter) => void; dark: boolean }) {
  const idle = dark ? "bg-slate-800 text-slate-300" : "bg-gray-100 text-gray-700";
  const filters: StateFilter[] = ["all", ...STATE_ORDER];
  return (
    <div className="flex flex-wrap gap-2">
      {filters.map((f) => (
        <button key={f} type="button" aria-pressed={filter === f} onClick={() => onFilter(f)}
          className={`rounded-full px-3 py-1 text-xs ${filter === f ? "bg-blue-600 text-white" : idle}`}>
          {f === "all" ? "All" : STATE_LABEL[f]} {counts[f]}
        </button>
      ))}
    </div>
  );
}

interface Repair {
  pending: string | null;
  notice: RepairNotice | null;
  send: (req: RepairRequest) => void;
}

/** Admin only. Runs the replacement search now; it also runs once a day. */
function SearchBar({ feeds, repair, dark }: { feeds: FeedStatus[]; repair: Repair; dark: boolean }) {
  const due = feeds.filter(needsNewAddress).length;
  const searching = repair.pending === "";
  const notice = repair.notice;
  let label = "Search for new addresses";
  if (searching) label = "Searching\u2026 up to a minute";
  return (
    <div className="flex flex-wrap items-center gap-3 text-sm">
      <button type="button" disabled={repair.pending !== null} onClick={() => repair.send({ action: "search" })}
        className="rounded-md bg-blue-600 px-3 py-1 text-xs text-white disabled:opacity-50">{label}</button>
      <span className={muted(dark)}>{due} {due === 1 ? "feed needs" : "feeds need"} a new address. A search also runs every day.</span>
      {notice !== null && notice.source === "" && (
        <span role={notice.error ? "alert" : "status"} className={notice.error ? "text-red-600" : muted(dark)}>{notice.text}</span>
      )}
    </div>
  );
}

const BAR_W = 3;
const STEP = 4;
const PLOT_H = 22;
const MARK_H = 3;

function markClass(day: FeedDay): string {
  const mark = dayMark(day);
  if (mark === "all") return "fill-red-500";
  if (mark === "some") return "fill-amber-500";
  return "fill-transparent";
}

/** New articles per day on the feed's own scale, with a mark under failed days. */
function DayBars({ days, dark }: { days: FeedDay[]; dark: boolean }) {
  const max = Math.max(1, ...days.map((d) => d.arrived));
  const height = PLOT_H + 2 + MARK_H;
  return (
    <svg width={days.length * STEP} height={height} role="img" aria-label={`New articles per day, highest ${max}`}>
      {days.map((d, i) => {
        const h = d.arrived === 0 ? 0 : Math.max(1, Math.round((d.arrived / max) * PLOT_H));
        return (
          <g key={d.day}>
            <title>{dayTitle(d)}</title>
            <rect x={i * STEP} y={0} width={STEP} height={height} className="fill-transparent" />
            <rect x={i * STEP} y={PLOT_H - h} width={BAR_W} height={h} rx={1} className={dark ? "fill-slate-500" : "fill-slate-400"} />
            <rect x={i * STEP} y={PLOT_H + 2} width={BAR_W} height={MARK_H} className={markClass(d)} />
          </g>
        );
      })}
    </svg>
  );
}

function reasonTone(state: FeedState, dark: boolean): string {
  if (!needsAction(state)) return muted(dark);
  return dark ? "text-red-300" : "text-red-700";
}

function StateCell({ feed, dark }: { feed: FeedStatus; dark: boolean }) {
  const reason = reasonLine(feed);
  return (
    <td className="px-3 py-2 align-top">
      <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
        <span aria-hidden className={`h-2 w-2 rounded-full ${DOT[feed.state]}`} />
        {STATE_LABEL[feed.state]}
      </span>
      {reason !== null && <p className={`mt-0.5 max-w-xs text-xs ${reasonTone(feed.state, dark)}`}>{reason}</p>}
    </td>
  );
}

function FeedRowView({ feed, now, dark }: { feed: FeedStatus; now: string; dark: boolean }) {
  const pct = readPercent(feed);
  const num = "px-3 py-2 text-right align-top tabular-nums";
  return (
    <tr className={dark ? "border-b border-slate-800" : "border-b border-gray-100"}>
      <td className="px-3 py-2 align-top">
        <a href={feed.url} target="_blank" rel="noopener noreferrer" className="font-medium hover:underline">{feed.name}</a>
        <p className={`text-xs ${muted(dark)}`}>{feed.category}</p>
      </td>
      <StateCell feed={feed} dark={dark} />
      <td className={`px-3 py-2 align-top whitespace-nowrap ${muted(dark)}`}>
        {feed.lastArrivalAt === null ? "None in 30 days" : ageLabel(feed.lastArrivalAt, now)}
      </td>
      <td className="px-3 py-2 align-top"><DayBars days={feed.days} dark={dark} /></td>
      <td className={num}>{feed.in7d}</td>
      <td className={num}>{feed.in30d}</td>
      <td className={num}>
        {feed.read30d}
        {pct !== null && <span className={`ml-1 text-xs ${muted(dark)}`}>{pct}%</span>}
      </td>
    </tr>
  );
}

const COLUMNS: { key: SortKey | null; label: string; right?: boolean }[] = [
  { key: "name", label: "Feed" },
  { key: "state", label: "Status" },
  { key: "lastArrivalAt", label: "Last arrival" },
  { key: null, label: "Last 30 days" },
  { key: "in7d", label: "In 7 d", right: true },
  { key: "in30d", label: "In 30 d", right: true },
  { key: "read30d", label: "Read 30 d", right: true },
];

function HeaderCell({ column, sort, onSort }: { column: (typeof COLUMNS)[number]; sort: Sort; onSort: (k: SortKey) => void }) {
  const align = column.right ? "text-right" : "text-left";
  const key = column.key;
  if (key === null) return <th className={`px-3 py-2 font-medium ${align}`}>{column.label}</th>;
  let ariaSort: "ascending" | "descending" | "none" = "none";
  let arrow = "";
  if (sort.key === key) {
    ariaSort = sort.desc ? "descending" : "ascending";
    arrow = sort.desc ? " ↓" : " ↑";
  }
  return (
    <th aria-sort={ariaSort} className={`px-3 py-2 font-medium ${align}`}>
      <button type="button" onClick={() => onSort(key)} className="font-medium hover:underline">{column.label}{arrow}</button>
    </th>
  );
}

function HeaderRow({ sort, onSort, dark }: { sort: Sort; onSort: (k: SortKey) => void; dark: boolean }) {
  return (
    <tr className={`text-xs ${dark ? "bg-slate-800/60 text-slate-400" : "bg-gray-50 text-gray-500"}`}>
      {COLUMNS.map((c) => <HeaderCell key={c.label} column={c} sort={sort} onSort={onSort} />)}
    </tr>
  );
}

interface FeedRowsProps {
  feed: FeedStatus;
  now: string;
  dark: boolean;
  /** Null for a visitor who is not the admin. */
  repair: Repair | null;
}

function FeedRows({ feed, now, dark, repair }: FeedRowsProps) {
  const showRepair = repair !== null && showsRepair(feed);
  let notice: RepairNotice | null = null;
  if (repair !== null && repair.notice?.source === feed.name) notice = repair.notice;
  return (
    <>
      <FeedRowView feed={feed} now={now} dark={dark} />
      {showRepair && (
        <RepairRow feed={feed} now={now} dark={dark} busy={repair.pending !== null} notice={notice} onAction={repair.send} />
      )}
    </>
  );
}

export default function StatusTab({ scope, dark, searchQuery, dataVersion }: StatusTabProps) {
  const { load, reload } = useFeedStatus(dataVersion, scope);
  const isAdmin = useIsAdmin();
  const repair = useFeedRepair(reload);
  const [filter, setFilter] = useState<StateFilter>("all");
  const [sort, setSort] = useState<Sort>({ key: "state", desc: false });
  const feeds = load.status === "ready" ? load.report.feeds : [];
  const counts = useMemo(() => countByState(feeds), [feeds]);
  const shown = useMemo(() => visibleFeeds(feeds, filter, searchQuery, sort), [feeds, filter, searchQuery, sort]);

  if (load.status === "loading") return <Message dark={dark}>Loading feed status…</Message>;
  if (load.status === "error") {
    return (
      <Message dark={dark}>
        <p role="alert">Could not load feed status: {load.message}</p>
        <button type="button" onClick={() => void reload()} className="mt-3 rounded-md border px-3 py-1 text-xs">Retry</button>
      </Message>
    );
  }
  return (
    <div className={`space-y-3 p-4 ${dark ? "text-slate-100" : "text-gray-900"}`}>
      <RunLine report={load.report} dark={dark} />
      {isAdmin && <SearchBar feeds={feeds} repair={repair} dark={dark} />}
      <StateChips counts={counts} filter={filter} onFilter={setFilter} dark={dark} />
      <p className={`text-xs ${muted(dark)}`}>
        Bars: new articles per day for the last 30 days (UTC), on each feed&apos;s own scale. Red mark: every fetch failed that day. Amber mark: some fetches failed. No new articles: none arrived for 7 days. Read: articles opened from this dashboard.
      </p>
      <div className={`overflow-x-auto rounded-lg border ${dark ? "border-slate-800 bg-slate-900" : "border-gray-200 bg-white"}`}>
        <table className="w-full min-w-[860px] text-sm">
          <thead><HeaderRow sort={sort} onSort={(k) => setSort(nextSort(sort, k))} dark={dark} /></thead>
          <tbody>
            {shown.map((f) => (
              <FeedRows key={f.name} feed={f} now={load.report.now} dark={dark} repair={isAdmin ? repair : null} />
            ))}
          </tbody>
        </table>
        {feeds.length === 0 && scope === "ai" && <AiEmptyState subject="AI feeds" dark={dark} />}
        {shown.length === 0 && (feeds.length > 0 || scope === "world") && <Message dark={dark}>{emptyMessage(searchQuery)}</Message>}
      </div>
    </div>
  );
}
