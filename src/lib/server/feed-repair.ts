import type { SourceMeta } from "@/lib/types";
import type { Sql, SqlRow } from "./db";

// Feed repair: what the admin decided for a feed (an approved address, kept,
// or off), what the last replacement search found, and the working addresses
// it offers. Tables in migrations/015_feed_repair.sql.

export type Hold = "kept" | "off";
export type CandidateMethod = "link" | "path" | "google";

export interface FeedRepair {
  /** The address the admin approved; null keeps sources-data.json. */
  url: string | null;
  /** The sources-data.json address that `url` replaced. */
  replaces: string | null;
  approvedAt: string | null;
  hold: Hold | null;
  searchedAt: string | null;
  searchNote: string | null;
}

export interface FeedCandidate {
  url: string;
  method: CandidateMethod;
  itemsIn7d: number;
  newestItemAt: string;
  titles: string[];
}

export interface CandidateSets {
  /** Per feed, the addresses on offer, best first. */
  offered: Map<string, FeedCandidate[]>;
  /** Per feed, the addresses the admin rejected. */
  rejected: Map<string, Set<string>>;
}

const HOLDS: Hold[] = ["kept", "off"];
const METHODS: CandidateMethod[] = ["link", "path", "google"];

function isoOrNull(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const ms = value instanceof Date ? value.getTime() : new Date(String(value)).getTime();
  if (Number.isNaN(ms)) throw new Error(`feed-repair: invalid timestamp ${String(value)}`);
  return new Date(ms).toISOString();
}

function textOrNull(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  return String(value);
}

function toHold(value: unknown): Hold | null {
  if (value === null || value === undefined) return null;
  if (!HOLDS.includes(value as Hold)) throw new Error(`feed-repair: invalid hold ${String(value)}`);
  return value as Hold;
}

export async function loadFeedRepairs(sql: Sql): Promise<Map<string, FeedRepair>> {
  const rows = await sql`
    SELECT source_name, url, replaces, approved_at, hold, searched_at, search_note FROM feed_repairs
  `;
  const repairs = new Map<string, FeedRepair>();
  for (const row of rows) {
    repairs.set(String(row.source_name), {
      url: textOrNull(row.url),
      replaces: textOrNull(row.replaces),
      approvedAt: isoOrNull(row.approved_at),
      hold: toHold(row.hold),
      searchedAt: isoOrNull(row.searched_at),
      searchNote: textOrNull(row.search_note),
    });
  }
  return repairs;
}

/** Pure. The approved address that replaces `fileUrl`, the feed's address in
 * sources-data.json; null when there is none, or when the file has changed
 * the address since the approval (the file wins). */
export function approvedUrl(repair: FeedRepair | undefined, fileUrl: string): string | null {
  if (repair === undefined || repair.url === null) return null;
  if (repair.replaces !== fileUrl) return null;
  return repair.url;
}

/** Pure. The sources that ingest fetches: an approved address replaces the
 * feed's address (and its altUrl, a mirror of the old address); a feed that
 * the admin turned off is left out. */
export function applyFeedRepairs(sources: SourceMeta[], repairs: Map<string, FeedRepair>): SourceMeta[] {
  const applied: SourceMeta[] = [];
  for (const s of sources) {
    const repair = repairs.get(s.name);
    if (repair?.hold === "off") continue;
    const url = approvedUrl(repair, s.url);
    if (url === null) {
      applied.push(s);
      continue;
    }
    applied.push({ name: s.name, category: s.category, tier: s.tier, type: s.type, url, site: s.site });
  }
  return applied;
}

function methodRank(method: CandidateMethod): number {
  if (method === "google") return 1; // a search page of another site, not the publisher's own feed
  return 0;
}

function compareCandidates(a: FeedCandidate, b: FeedCandidate): number {
  const byMethod = methodRank(a.method) - methodRank(b.method);
  if (byMethod !== 0) return byMethod;
  if (a.itemsIn7d !== b.itemsIn7d) return b.itemsIn7d - a.itemsIn7d;
  if (a.newestItemAt !== b.newestItemAt) return b.newestItemAt.localeCompare(a.newestItemAt);
  return a.url.localeCompare(b.url);
}

/** Pure. The publisher's own feeds first, then the most articles in 7 days,
 * then the newest article. */
export function rankCandidates(candidates: FeedCandidate[]): FeedCandidate[] {
  return [...candidates].sort(compareCandidates);
}

function toCandidate(row: SqlRow): FeedCandidate {
  const method = row.method as CandidateMethod;
  if (!METHODS.includes(method)) throw new Error(`feed-repair: invalid method ${String(row.method)}`);
  if (!Array.isArray(row.sample_titles)) throw new Error("feed-repair: sample_titles is not an array");
  return {
    url: String(row.url),
    method,
    itemsIn7d: Number(row.items_7d),
    newestItemAt: isoOrNull(row.newest_item_at) ?? "",
    titles: row.sample_titles.map(String),
  };
}

export async function loadCandidates(sql: Sql): Promise<CandidateSets> {
  const rows = await sql`
    SELECT source_name, url, method, rejected, items_7d, newest_item_at, sample_titles FROM feed_candidates
  `;
  const offered = new Map<string, FeedCandidate[]>();
  const rejected = new Map<string, Set<string>>();
  for (const row of rows) {
    const name = String(row.source_name);
    if (row.rejected === true) {
      rejected.set(name, (rejected.get(name) ?? new Set()).add(String(row.url)));
      continue;
    }
    offered.set(name, [...(offered.get(name) ?? []), toCandidate(row)]);
  }
  for (const [name, list] of offered) offered.set(name, rankCandidates(list));
  return { offered, rejected };
}

/** Records one search: the working addresses it found replace the earlier
 * offers (rejected addresses stay rejected), and the note says what it found.
 * An address the admin approved while the search ran is not offered again.
 * One statement, so a failure leaves the earlier search in place. */
export async function saveSearch(sql: Sql, source: string, found: FeedCandidate[], note: string, now: Date): Promise<void> {
  const at = now.toISOString();
  await sql`
    WITH incoming AS (
      SELECT c->>'url' AS url, c->>'method' AS method, (c->>'itemsIn7d')::int AS items_7d,
        (c->>'newestItemAt')::timestamptz AS newest_item_at, c->'titles' AS sample_titles
      FROM jsonb_array_elements(${JSON.stringify(found)}::jsonb) AS c
      WHERE NOT EXISTS (SELECT 1 FROM feed_repairs r WHERE r.source_name = ${source} AND r.url = c->>'url')
    ), stale AS (
      DELETE FROM feed_candidates
      WHERE source_name = ${source} AND NOT rejected AND url NOT IN (SELECT url FROM incoming)
    ), upserted AS (
      INSERT INTO feed_candidates (source_name, url, method, checked_at, items_7d, newest_item_at, sample_titles)
      SELECT ${source}, url, method, ${at}::timestamptz, items_7d, newest_item_at, sample_titles FROM incoming
      ON CONFLICT (source_name, url) DO UPDATE SET
        method = EXCLUDED.method, checked_at = EXCLUDED.checked_at, items_7d = EXCLUDED.items_7d,
        newest_item_at = EXCLUDED.newest_item_at, sample_titles = EXCLUDED.sample_titles
    )
    INSERT INTO feed_repairs (source_name, searched_at, search_note)
    VALUES (${source}, ${at}::timestamptz, ${note})
    ON CONFLICT (source_name) DO UPDATE SET searched_at = EXCLUDED.searched_at, search_note = EXCLUDED.search_note
  `;
}

/** Makes an offered address the feed's address in place of `replaces`, its
 * address in sources-data.json. The feed's other offers go, and its search
 * starts over if the new address goes quiet too. Returns false when the
 * address is not on offer for this feed, or another feed uses it already. */
export async function approveCandidate(sql: Sql, source: string, url: string, replaces: string, now: Date): Promise<boolean> {
  const rows = await sql`
    WITH chosen AS (
      SELECT url FROM feed_candidates
      WHERE source_name = ${source} AND url = ${url} AND NOT rejected
        AND NOT EXISTS (SELECT 1 FROM feed_repairs WHERE url = ${url} AND source_name <> ${source})
    ), cleared AS (
      DELETE FROM feed_candidates
      WHERE source_name = ${source} AND NOT rejected AND EXISTS (SELECT 1 FROM chosen)
    )
    INSERT INTO feed_repairs (source_name, url, replaces, approved_at)
    SELECT ${source}, url, ${replaces}, ${now.toISOString()}::timestamptz FROM chosen
    ON CONFLICT (source_name) DO UPDATE SET
      url = EXCLUDED.url, replaces = EXCLUDED.replaces, approved_at = EXCLUDED.approved_at,
      hold = NULL, searched_at = NULL, search_note = NULL
    RETURNING source_name
  `;
  return rows.length === 1;
}

/** Goes back to the feed's address in sources-data.json. Returns false when
 * the feed has no approved address. */
export async function restoreAddress(sql: Sql, source: string): Promise<boolean> {
  const rows = await sql`
    UPDATE feed_repairs SET url = NULL, replaces = NULL, approved_at = NULL
    WHERE source_name = ${source} AND url IS NOT NULL
    RETURNING source_name
  `;
  return rows.length === 1;
}

/** Stops offering this address for this feed. Returns false when it is not on offer. */
export async function rejectCandidate(sql: Sql, source: string, url: string): Promise<boolean> {
  const rows = await sql`
    UPDATE feed_candidates SET rejected = true
    WHERE source_name = ${source} AND url = ${url} AND NOT rejected
    RETURNING url
  `;
  return rows.length === 1;
}

/** kept: no more searches. off: no more searches and no fetches. null: both resume. */
export async function setHold(sql: Sql, source: string, hold: Hold | null): Promise<void> {
  await sql`
    INSERT INTO feed_repairs (source_name, hold) VALUES (${source}, ${hold})
    ON CONFLICT (source_name) DO UPDATE SET hold = EXCLUDED.hold
  `;
}
