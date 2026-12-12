import { searchFeed, siteOf, type SearchResult } from "@/lib/feed-discovery";
import { needsNewAddress } from "@/components/status/status-logic";
import { isFetchableFeed } from "@/lib/feed-fetcher";
import type { SourceMeta } from "@/lib/types";
import type { Sql } from "./db";
import { loadCandidates, saveSearch } from "./feed-repair";
import { loadFeedStatus, type FeedStatus } from "./feed-status";
import { loadSources } from "./run-ingest";
import { getSettings } from "./settings";

// One run of the replacement search: the daily job (/api/feed-repair/cron)
// and the admin's Search button (/api/feed-repair) both call runRepairSearch.

/** No feed starts after this time from the start of a run. One feed takes at
 * most about 16 s (home page 5 s, then its addresses in parallel, 11 s), so a
 * run ends inside the 60 s function limit. */
export const SEARCH_BUDGET_MS = 30_000;
const SEARCH_CONCURRENCY = 4;

export interface SearchRun {
  /** Feeds that need a new address. */
  total: number;
  searched: number;
  withOffer: number;
  /** Feeds in the queue that this run had no time for. */
  left: number;
}

/** Pure. Broken or silent feeds that the admin did not keep or turn off,
 * never searched first, then the oldest search first. */
export function searchQueue(feeds: FeedStatus[]): FeedStatus[] {
  const due = feeds.filter(needsNewAddress);
  return due.sort((a, b) => {
    const at = a.searchedAt ?? "";
    const bt = b.searchedAt ?? "";
    if (at !== bt) return at.localeCompare(bt);
    return a.name.localeCompare(b.name);
  });
}

async function searchOne(source: SourceMeta, exclude: Set<string>): Promise<SearchResult> {
  try {
    return await searchFeed(source, exclude);
  } catch (e) {
    // Recorded as this feed's result, so one bad feed cannot stay first in the queue.
    console.error(`[feed-repair] search for "${source.name}" failed`, e);
    return { found: [], note: `The search failed: ${e instanceof Error ? e.message : String(e)}` };
  }
}

/** Pure. The feed as the search sees it: its current address, and the
 * publisher's site from its sources-data.json entry, since an approved
 * address may sit on another host (feeds.feedburner.com, for one). */
function searchSource(file: SourceMeta, url: string): SourceMeta {
  const site = siteOf(file);
  if (site === null) return { ...file, url };
  return { ...file, url, site };
}

/** Pure. The addresses the search must not offer for `feed`: its current
 * address, other feeds' addresses (in the file and current), and the ones
 * the admin rejected. Its own file address is allowed when it is replaced. */
function excludedFor(feed: FeedStatus, files: SourceMeta[], current: FeedStatus[], rejected: Set<string> | undefined): Set<string> {
  const others = files.filter((s) => s.name !== feed.name).map((s) => s.url);
  return new Set([...others, ...current.map((f) => f.url), ...(rejected ?? [])]);
}

export interface SearchDeps {
  sources: SourceMeta[];
  /** Milliseconds now; the run stops starting feeds after `deadline`. */
  clock: () => number;
  deadline: number;
}

/** Searches the queue with SEARCH_CONCURRENCY workers until the deadline.
 * Each result is saved as soon as it is ready. */
export async function runRepairSearch(sql: Sql, deps: SearchDeps): Promise<SearchRun> {
  const refs = deps.sources.map((s) => ({ name: s.name, category: s.category, url: s.url }));
  const report = await loadFeedStatus(sql, refs, new Date(deps.clock()));
  const queue = searchQueue(report.feeds);
  const { rejected } = await loadCandidates(sql);
  const byName = new Map(deps.sources.map((s) => [s.name, s]));
  const results: boolean[] = [];
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < queue.length && deps.clock() <= deps.deadline) {
      const feed = queue[next++];
      const source = searchSource(byName.get(feed.name)!, feed.url);
      const exclude = excludedFor(feed, deps.sources, report.feeds, rejected.get(feed.name));
      const result = await searchOne(source, exclude);
      await saveSearch(sql, feed.name, result.found, result.note, new Date(deps.clock()));
      results.push(result.found.length > 0);
    }
  };
  const settled = await Promise.allSettled(Array.from({ length: SEARCH_CONCURRENCY }, worker));
  const failure = settled.find((s): s is PromiseRejectedResult => s.status === "rejected");
  if (failure !== undefined) throw failure.reason; // a database write failed
  return {
    total: queue.length,
    searched: results.length,
    withOffer: results.filter(Boolean).length,
    left: queue.length - results.length,
  };
}

/** The run of both routes, on the feeds in sources-data.json. Null when the
 * operator paused activity: a paused site makes no feed fetch. */
export async function searchNow(sql: Sql): Promise<SearchRun | null> {
  const settings = await getSettings(sql);
  if (settings.activity_paused === 1) return null;
  const sources = loadSources().filter(isFetchableFeed);
  return runRepairSearch(sql, { sources, clock: Date.now, deadline: Date.now() + SEARCH_BUDGET_MS });
}
