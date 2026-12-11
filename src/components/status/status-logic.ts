import type { FeedState, FeedStatus, FeedDay } from "@/lib/server/feed-status";

export type StateFilter = FeedState | "all";
export type SortKey = "name" | "state" | "lastArrivalAt" | "in7d" | "in30d" | "read30d";
export interface Sort {
  key: SortKey;
  desc: boolean;
}

export const STATE_ORDER: FeedState[] = ["broken", "failing", "unchecked", "ok"];
export const STATE_LABEL: Record<FeedState, string> = {
  broken: "Broken",
  failing: "Failing",
  unchecked: "No checks yet",
  ok: "OK",
};
/** A collection run is due every 30 minutes (.github/workflows/ingest.yml). */
export const STALE_RUN_MS = 60 * 60 * 1000;
/** The fetcher keeps items of the last 7 days (feed-fetcher.ts). */
export const QUIET_AFTER_MS = 7 * 24 * 60 * 60 * 1000;

/** Pure. True when no article arrived in QUIET_AFTER_MS before `now`. */
export function isQuiet(feed: FeedStatus, now: string): boolean {
  if (feed.lastArrivalAt === null) return true;
  return Date.parse(now) - Date.parse(feed.lastArrivalAt) > QUIET_AFTER_MS;
}

export function countByState(feeds: FeedStatus[]): Record<StateFilter, number> {
  const counts: Record<StateFilter, number> = { all: feeds.length, broken: 0, failing: 0, unchecked: 0, ok: 0 };
  for (const f of feeds) counts[f.state] += 1;
  return counts;
}

function compare(a: FeedStatus, b: FeedStatus, key: SortKey): number {
  if (key === "name") return a.name.localeCompare(b.name);
  if (key === "state") return STATE_ORDER.indexOf(a.state) - STATE_ORDER.indexOf(b.state);
  if (key === "lastArrivalAt") return (a.lastArrivalAt ?? "").localeCompare(b.lastArrivalAt ?? "");
  return a[key] - b[key];
}

/** Pure. The feeds that the filter and the search text keep, in sort order.
 * Ties are in name order. */
export function visibleFeeds(feeds: FeedStatus[], filter: StateFilter, query: string, sort: Sort): FeedStatus[] {
  const q = query.trim().toLowerCase();
  const kept = feeds.filter((f) => {
    if (filter !== "all" && f.state !== filter) return false;
    if (q === "") return true;
    return f.name.toLowerCase().includes(q) || f.category.toLowerCase().includes(q);
  });
  const sign = sort.desc ? -1 : 1;
  return kept.sort((a, b) => {
    const order = sign * compare(a, b, sort.key);
    if (order !== 0) return order;
    return a.name.localeCompare(b.name);
  });
}

/** Pure. A first click on a number or date column sorts high to low. */
export function nextSort(current: Sort, key: SortKey): Sort {
  if (current.key === key) return { key, desc: !current.desc };
  return { key, desc: key !== "name" && key !== "state" };
}

/** Pure. The age of `iso` at the server time `now`: "just now", "14 min ago",
 * "3 h ago" or "5 d ago". Both times come from the server, so the visitor's
 * clock cannot change the text. */
export function ageLabel(iso: string, now: string): string {
  const mins = Math.floor((Date.parse(now) - Date.parse(iso)) / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} h ago`;
  return `${Math.floor(hours / 24)} d ago`;
}

export function emptyMessage(query: string): string {
  const q = query.trim();
  if (q === "") return "No feeds match this filter.";
  return `No feeds match \u201C${q}\u201D.`;
}

export function shortDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}

/** Pure. The second line of the status cell; null for a healthy or unchecked feed. */
export function reasonLine(feed: FeedStatus): string | null {
  const error = feed.lastError ?? "Unknown error";
  if (feed.state === "failing") return `Last fetch failed: ${error}`;
  if (feed.state !== "broken") return null;
  if (feed.lastOkAt === null) return `No successful fetch on record. ${error}`;
  return `No successful fetch since ${shortDate(feed.lastOkAt)}. ${error}`;
}

/** Pure. The share of the 30-day arrivals that a visitor opened, or null with no arrivals. */
export function readPercent(feed: FeedStatus): number | null {
  if (feed.in30d === 0) return null;
  return Math.round((feed.read30d / feed.in30d) * 100);
}

/** Pure. "all" when every fetch of the day failed, "some" when a part failed. */
export function dayMark(day: FeedDay): "all" | "some" | "none" {
  if (day.failures === 0) return "none";
  if (day.failures >= day.checks) return "all";
  return "some";
}

export function dayTitle(day: FeedDay): string {
  const articles = `${day.arrived} new article${day.arrived === 1 ? "" : "s"}`;
  if (day.checks === 0) return `${shortDate(day.day)}: ${articles}, no fetch results`;
  return `${shortDate(day.day)}: ${articles}, ${day.failures} of ${day.checks} fetches failed`;
}
