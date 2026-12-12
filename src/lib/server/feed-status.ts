import type { FeedDiagnostic } from "@/lib/types";
import type { Sql, SqlRow } from "./db";
import { approvedUrl, loadCandidates, loadFeedRepairs, type FeedCandidate, type FeedRepair, type Hold } from "./feed-repair";

// The Status tab: per feed, the fetch results of each ingest run (one row per
// feed per UTC day in feed_checks_daily), the articles that arrived, and the
// articles that a visitor opened (articles.read_at).

export const STATUS_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;
/** A feed with no successful fetch in this time before its last check is broken. */
export const BROKEN_AFTER_MS = DAY_MS;
/** A feed with no new article in this time before its last check is silent. */
export const SILENT_AFTER_MS = 7 * DAY_MS;
const MAX_LINK_LENGTH = 8192;

/** broken: fetches fail. silent: fetches work, but no new article in 7 days.
 * failing: the last fetch failed, one in the day before worked. quiet: silent,
 * and the admin kept it. off: the admin turned it off; it is not fetched. */
export type FeedState = "broken" | "silent" | "failing" | "unchecked" | "quiet" | "off" | "ok";

export interface FeedCheck {
  sourceName: string;
  ok: boolean;
  error: string | null;
}

export interface FeedDay {
  day: string; // YYYY-MM-DD, UTC
  arrived: number;
  checks: number;
  failures: number;
}

export interface FeedSourceRef {
  name: string;
  category: string;
  url: string;
}

export interface FeedStatus extends FeedSourceRef {
  state: FeedState;
  in7d: number;
  in30d: number;
  read30d: number;
  lastArrivalAt: string | null;
  lastCheckedAt: string | null;
  lastOkAt: string | null;
  /** The newest fetch error; null unless the state is broken or failing. */
  lastError: string | null;
  days: FeedDay[]; // STATUS_DAYS entries, oldest first
  hold: Hold | null;
  /** True when `url` is an address the admin approved. */
  replaced: boolean;
  /** When the admin approved `url`; null unless replaced. */
  approvedAt: string | null;
  searchedAt: string | null;
  searchNote: string | null;
  /** The best working address that a search offers; null when none. */
  candidate: FeedCandidate | null;
}

export interface FeedStatusReport {
  now: string;
  lastRunAt: string | null;
  feeds: FeedStatus[];
}

/** Pure. One check per feed that this run really requested. A fresh cache
 * hit (fromCache, and the phase is not "failed") sent no request. A valid
 * feed with no item from the last 7 days is a successful check: the feed
 * works and is quiet, which the Last arrival column shows. */
export function toFeedChecks(diagnostics: FeedDiagnostic[]): FeedCheck[] {
  const checks: FeedCheck[] = [];
  for (const d of diagnostics) {
    if (d.fromCache === true && d.phase !== "failed") continue;
    const failed = d.phase === "failed" && d.errorType !== "no_recent_items";
    let error: string | null = null;
    if (failed) error = d.error ?? "Unknown error";
    checks.push({ sourceName: d.sourceName, ok: !failed, error });
  }
  return checks;
}

/** Adds this run's checks to today's row of each feed and deletes rows older
 * than the Status tab shows. Returns the number of checks written. */
export async function recordFeedChecks(sql: Sql, diagnostics: FeedDiagnostic[], now: Date): Promise<number> {
  const checks = toFeedChecks(diagnostics);
  const at = now.toISOString();
  if (checks.length > 0) {
    await sql`
      INSERT INTO feed_checks_daily (source_name, day, checks, failures, last_checked_at, last_ok_at, last_error)
      SELECT name, (${at}::timestamptz AT TIME ZONE 'UTC')::date, 1, CASE WHEN ok THEN 0 ELSE 1 END,
        ${at}::timestamptz, CASE WHEN ok THEN ${at}::timestamptz END, err
      FROM UNNEST(
        ${checks.map((c) => c.sourceName)}::text[],
        ${checks.map((c) => c.ok)}::boolean[],
        ${checks.map((c) => c.error)}::text[]
      ) AS t(name, ok, err)
      ON CONFLICT (source_name, day) DO UPDATE SET
        checks = feed_checks_daily.checks + 1,
        failures = feed_checks_daily.failures + EXCLUDED.failures,
        last_checked_at = EXCLUDED.last_checked_at,
        last_ok_at = COALESCE(EXCLUDED.last_ok_at, feed_checks_daily.last_ok_at),
        last_error = COALESCE(EXCLUDED.last_error, feed_checks_daily.last_error)
    `;
  }
  await sql`
    DELETE FROM feed_checks_daily
    WHERE day < (${at}::timestamptz AT TIME ZONE 'UTC')::date - ${STATUS_DAYS}::int
  `;
  return checks.length;
}

/** Pure. The link in a POST /api/read body, or null when the body is invalid. */
export function parseReadLink(body: unknown): string | null {
  if (typeof body !== "object" || body === null) return null;
  const link = (body as { link?: unknown }).link;
  if (typeof link !== "string" || link.length > MAX_LINK_LENGTH) return null;
  if (link.includes("\u0000")) return null; // PostgreSQL text cannot hold NUL
  if (!link.isWellFormed()) return null; // a lone surrogate cannot be sent as UTF-8
  if (!/^https?:\/\//i.test(link)) return null;
  return link;
}

/** Sets read_at on the articles with this link that nobody opened before.
 * Returns the number of articles marked. A link that is no article marks none. */
export async function markRead(sql: Sql, link: string, now: Date): Promise<number> {
  const rows = await sql`
    UPDATE articles SET read_at = ${now.toISOString()}::timestamptz
    WHERE link = ${link} AND read_at IS NULL
    RETURNING id
  `;
  return rows.length;
}

/** Pure. The STATUS_DAYS UTC days that end today, oldest first. */
export function chartDays(now: Date): string[] {
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const days: string[] = [];
  for (let i = STATUS_DAYS - 1; i >= 0; i--) {
    days.push(new Date(today - i * DAY_MS).toISOString().slice(0, 10));
  }
  return days;
}

/** Pure. The state of the fetches alone. Broken: no success in BROKEN_AFTER_MS
 * before the last check. Both times come from the last check, so a stopped
 * ingest makes no feed broken. */
export function classifyFetch(lastCheckedAt: number | null, lastOkAt: number | null): FeedState {
  if (lastCheckedAt === null) return "unchecked";
  if (lastOkAt !== null && lastOkAt >= lastCheckedAt) return "ok";
  if (lastOkAt !== null && lastCheckedAt - lastOkAt < BROKEN_AFTER_MS) return "failing";
  return "broken";
}

export interface FeedTimes {
  lastChecked: number | null;
  lastOk: number | null;
  lastArrival: number | null;
}

/** Pure. A feed whose fetches work but that added no article in
 * SILENT_AFTER_MS before its last check is silent, or quiet if the admin kept
 * it. Measured from the last check, so a stopped ingest makes no feed silent. */
export function classifyFeed(times: FeedTimes, hold: Hold | null): FeedState {
  if (hold === "off") return "off";
  const fetchState = classifyFetch(times.lastChecked, times.lastOk);
  if (fetchState === "unchecked" || fetchState === "broken") return fetchState;
  const lastChecked = times.lastChecked ?? 0;
  const silent = times.lastArrival === null || lastChecked - times.lastArrival >= SILENT_AFTER_MS;
  if (!silent) return fetchState;
  if (hold === "kept") return "quiet";
  return "silent";
}

interface Tally {
  in7d: number;
  in30d: number;
  read30d: number;
  lastArrival: number | null;
  lastChecked: number | null;
  lastOk: number | null;
  lastError: string | null;
  lastErrorAt: number | null;
  arrived: Map<string, number>;
  checks: Map<string, { checks: number; failures: number }>;
}

function newTally(): Tally {
  return {
    in7d: 0, in30d: 0, read30d: 0, lastArrival: null, lastChecked: null, lastOk: null,
    lastError: null, lastErrorAt: null, arrived: new Map(), checks: new Map(),
  };
}

function toMs(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const ms = value instanceof Date ? value.getTime() : new Date(String(value)).getTime();
  if (Number.isNaN(ms)) throw new Error(`feed-status: invalid timestamp ${String(value)}`);
  return ms;
}

function later(a: number | null, b: number | null): number | null {
  if (a === null) return b;
  if (b === null) return a;
  return Math.max(a, b);
}

function addArticleRows(tallies: Map<string, Tally>, rows: SqlRow[]): void {
  for (const row of rows) {
    const t = tallies.get(String(row.source_name));
    if (t === undefined) continue; // a source no longer in sources-data.json
    const day = String(row.day);
    t.arrived.set(day, Number(row.arrived));
    t.in30d += Number(row.arrived);
    t.in7d += Number(row.arrived_7d);
    t.read30d += Number(row.read);
    t.lastArrival = later(t.lastArrival, toMs(row.last_arrival_at));
  }
}

function isNewer(candidate: number | null, current: number | null): boolean {
  if (current === null) return true;
  if (candidate === null) return false;
  return candidate > current;
}

function addCheckRows(tallies: Map<string, Tally>, rows: SqlRow[]): void {
  for (const row of rows) {
    const t = tallies.get(String(row.source_name));
    if (t === undefined) continue;
    const checkedAt = toMs(row.last_checked_at);
    t.checks.set(String(row.day), { checks: Number(row.checks), failures: Number(row.failures) });
    t.lastChecked = later(t.lastChecked, checkedAt);
    t.lastOk = later(t.lastOk, toMs(row.last_ok_at));
    if (row.last_error !== null && isNewer(checkedAt, t.lastErrorAt)) {
      t.lastError = String(row.last_error);
      t.lastErrorAt = checkedAt;
    }
  }
}

function isoOrNull(ms: number | null): string | null {
  if (ms === null) return null;
  return new Date(ms).toISOString();
}

export interface RepairInfo {
  repair: FeedRepair | undefined;
  candidate: FeedCandidate | undefined;
}

function toStatus(feed: FeedSourceRef, t: Tally, days: string[], info: RepairInfo): FeedStatus {
  const { repair, candidate } = info;
  const state = classifyFeed(t, repair?.hold ?? null);
  const approved = approvedUrl(repair, feed.url);
  let approvedAt: string | null = null;
  if (approved !== null && repair !== undefined) approvedAt = repair.approvedAt;
  const failed = state === "broken" || state === "failing";
  return {
    ...feed,
    url: approved ?? feed.url,
    state,
    in7d: t.in7d,
    in30d: t.in30d,
    read30d: t.read30d,
    lastArrivalAt: isoOrNull(t.lastArrival),
    lastCheckedAt: isoOrNull(t.lastChecked),
    lastOkAt: isoOrNull(t.lastOk),
    lastError: failed ? t.lastError : null,
    days: days.map((day) => {
      const c = t.checks.get(day);
      return { day, arrived: t.arrived.get(day) ?? 0, checks: c?.checks ?? 0, failures: c?.failures ?? 0 };
    }),
    hold: repair?.hold ?? null,
    replaced: approved !== null,
    approvedAt,
    searchedAt: repair?.searchedAt ?? null,
    searchNote: repair?.searchNote ?? null,
    candidate: candidate ?? null,
  };
}

export interface StatusRows {
  articles: SqlRow[];
  checks: SqlRow[];
  repairs: Map<string, FeedRepair>;
  /** Per feed, the working addresses on offer, best first. */
  offered: Map<string, FeedCandidate[]>;
}

/** Pure. One status per feed, in the order of `feeds`. Rows of sources that
 * are not in `feeds` are ignored. */
export function buildFeedStatus(feeds: FeedSourceRef[], rows: StatusRows, now: Date): FeedStatus[] {
  const tallies = new Map(feeds.map((f) => [f.name, newTally()]));
  addArticleRows(tallies, rows.articles);
  addCheckRows(tallies, rows.checks);
  const days = chartDays(now);
  return feeds.map((f) => {
    const info = { repair: rows.repairs.get(f.name), candidate: rows.offered.get(f.name)?.[0] };
    return toStatus(f, tallies.get(f.name)!, days, info);
  });
}

export async function loadFeedStatus(sql: Sql, feeds: FeedSourceRef[], now: Date): Promise<FeedStatusReport> {
  const at = now.toISOString();
  // articles keeps 30 days (ingest-writer.ts sweepRetention); one row per feed per UTC day.
  const articleRows = await sql`
    SELECT source_name,
      to_char((first_seen_at AT TIME ZONE 'UTC')::date, 'YYYY-MM-DD') AS day,
      COUNT(*)::int AS arrived,
      (COUNT(*) FILTER (WHERE first_seen_at >= ${at}::timestamptz - INTERVAL '7 days'))::int AS arrived_7d,
      COUNT(read_at)::int AS read,
      MAX(first_seen_at) AS last_arrival_at
    FROM articles
    WHERE first_seen_at >= ${at}::timestamptz - make_interval(days => ${STATUS_DAYS}::int)
    GROUP BY source_name, day
  `;
  const checkRows = await sql`
    SELECT source_name, to_char(day, 'YYYY-MM-DD') AS day, checks, failures,
      last_checked_at, last_ok_at, last_error
    FROM feed_checks_daily
  `;
  const [repairs, candidates] = await Promise.all([loadFeedRepairs(sql), loadCandidates(sql)]);
  const rows = { articles: articleRows, checks: checkRows, repairs, offered: candidates.offered };
  const statuses = buildFeedStatus(feeds, rows, now);
  const lastRun = statuses.reduce<number | null>((acc, s) => later(acc, toMs(s.lastCheckedAt)), null);
  return { now: at, lastRunAt: isoOrNull(lastRun), feeds: statuses };
}
