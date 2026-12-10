import { stripPublisherSuffix } from "../candidate-match";
import type { Sql, SqlRow } from "./db";
import { fold } from "./names";

// Mentions and counts of the listed names (docs/entities-spec.md 1.4, 3.7).
// A mention is a link to an article of the last 30 days, dated by
// published_at, else first_seen_at.

const DAY_MS = 24 * 60 * 60 * 1000;
const MENTION_DAYS = 30;
const RECENT_DAYS = 7;

export interface Mention {
  articleId: number;
  link: string;
  outlet: string;
  at: Date;
  /** title_en, else the title without its " - Publisher" end. */
  text: string;
}

export interface Headline {
  text: string;
  link: string;
  outlet: string;
  at: string;
}

export interface OutletFirst extends Headline {
  count: number;
}

export interface MentionStats {
  mentions7: number;
  mentions30: number;
  outlets30: number;
  lastMentionAt: string | null;
  articleIds: number[];
  headline: Headline | null;
  firstByOutlet: OutletFirst[];
}

export interface MentionSubject {
  name: string;
  person: boolean;
}

function toHeadline(mention: Mention): Headline {
  return { text: mention.text, link: mention.link, outlet: mention.outlet, at: mention.at.toISOString() };
}

function utcDay(date: Date): number {
  return Math.floor(date.getTime() / DAY_MS);
}

function namesIt(mention: Mention, subject: MentionSubject): boolean {
  const text = ` ${fold(mention.text)} `;
  const name = fold(subject.name);
  if (name !== "" && text.includes(` ${name} `)) return true;
  if (!subject.person) return false;
  const lastName = name.split(" ").pop() ?? "";
  return lastName !== "" && text.includes(` ${lastName} `);
}

// The UTC day of the last 7 with the most outlets; the later day on a tie.
function busiestDay(recent: Mention[]): number | null {
  const outletsByDay = new Map<number, Set<string>>();
  for (const mention of recent) {
    const day = utcDay(mention.at);
    const outlets = outletsByDay.get(day) ?? new Set<string>();
    outlets.add(mention.outlet);
    outletsByDay.set(day, outlets);
  }
  let best: number | null = null;
  let bestSize = -1;
  for (const [day, outlets] of outletsByDay) {
    if (outlets.size < bestSize) continue;
    if (best !== null && outlets.size === bestSize && day <= best) continue;
    best = day;
    bestSize = outlets.size;
  }
  return best;
}

// Spec 3.7 item 3. `sorted` is oldest first.
function pickHeadline(sorted: Mention[], recent: Mention[], subject: MentionSubject): Mention | null {
  const naming = sorted.filter((mention) => namesIt(mention, subject));
  const day = busiestDay(recent);
  const onDay = naming.find((mention) => utcDay(mention.at) === day);
  if (onDay) return onDay;
  if (naming.length > 0) return naming[naming.length - 1];
  if (sorted.length > 0) return sorted[sorted.length - 1];
  return null;
}

function firstByOutlet(sorted: Mention[]): OutletFirst[] {
  const byOutlet = new Map<string, OutletFirst>();
  for (const mention of sorted) {
    const entry = byOutlet.get(mention.outlet);
    if (entry) entry.count += 1;
    else byOutlet.set(mention.outlet, { ...toHeadline(mention), count: 1 });
  }
  return [...byOutlet.values()];
}

/** Pure. Counts of one name's mentions. The 7-day window starts at UTC
 * midnight 6 days before now, as the mockup does. */
export function mentionStats(mentions: Mention[], subject: MentionSubject, now: Date): MentionStats {
  const since30 = now.getTime() - MENTION_DAYS * DAY_MS;
  const since7 = (utcDay(now) - (RECENT_DAYS - 1)) * DAY_MS;
  const sorted = mentions.filter((m) => m.at.getTime() >= since30).sort((a, b) => a.at.getTime() - b.at.getTime());
  const recent = sorted.filter((m) => m.at.getTime() >= since7);
  const headline = pickHeadline(sorted, recent, subject);
  let lastMentionAt: string | null = null;
  if (sorted.length > 0) lastMentionAt = sorted[sorted.length - 1].at.toISOString();
  let headlineJson: Headline | null = null;
  if (headline) headlineJson = toHeadline(headline);
  return {
    mentions7: recent.length,
    mentions30: sorted.length,
    outlets30: new Set(sorted.map((m) => m.outlet)).size,
    lastMentionAt,
    articleIds: sorted.map((m) => m.articleId),
    headline: headlineJson,
    firstByOutlet: firstByOutlet(sorted),
  };
}

function toDate(value: unknown): Date {
  const date = value instanceof Date ? value : new Date(String(value));
  if (Number.isNaN(date.getTime())) throw new Error(`name-mentions: not a date: ${String(value)}`);
  return date;
}

/** Pure. One article row (id, link, source_name, title, title_en,
 * published_at, first_seen_at) as a mention. */
export function toMention(row: SqlRow): Mention {
  let text = stripPublisherSuffix(String(row.title));
  if (typeof row.title_en === "string" && row.title_en.trim() !== "") text = row.title_en;
  let at = row.published_at;
  if (at === null || at === undefined) at = row.first_seen_at;
  return { articleId: Number(row.id), link: String(row.link), outlet: String(row.source_name), at: toDate(at), text };
}

export interface LoadedMentions {
  byNorm: Map<string, Mention[]>;
  byId: Map<number, Mention[]>;
}

function groupMentions<K>(rows: SqlRow[], key: (row: SqlRow) => K): Map<K, Mention[]> {
  const grouped = new Map<K, Mention[]>();
  for (const row of rows) {
    const list = grouped.get(key(row)) ?? [];
    list.push(toMention(row));
    grouped.set(key(row), list);
  }
  return grouped;
}

/** Read-only. The mentions of the listed candidates and entities since
 * `since` (30 days back), in two queries. */
export async function loadMentions(sql: Sql, norms: string[], ids: number[], since: Date): Promise<LoadedMentions> {
  const sinceIso = since.toISOString();
  const candidateRows = await sql`
    SELECT ca.name_norm, a.id, a.link, a.source_name, a.title, a.title_en, a.published_at, a.first_seen_at
    FROM candidate_articles ca JOIN articles a ON a.id = ca.article_id
    WHERE ca.name_norm = ANY(${norms}::text[]) AND COALESCE(a.published_at, a.first_seen_at) >= ${sinceIso}::timestamptz`;
  const entityRows = await sql`
    SELECT ae.entity_id, a.id, a.link, a.source_name, a.title, a.title_en, a.published_at, a.first_seen_at
    FROM article_entities ae JOIN articles a ON a.id = ae.article_id
    WHERE ae.entity_id = ANY(${ids}::bigint[]) AND COALESCE(a.published_at, a.first_seen_at) >= ${sinceIso}::timestamptz`;
  return {
    byNorm: groupMentions(candidateRows, (row) => String(row.name_norm)),
    byId: groupMentions(entityRows, (row) => Number(row.entity_id)),
  };
}

export interface SinceSnooze {
  mentions: number;
  newOutlets: number;
}

/** Read-only. Spec 3.7 item 4 for snoozed and returned entities, over every
 * link they have: the mentions after snooze_at, and the outlets whose first
 * mention is after it (the rule wakeSnoozed uses). An entity with no link
 * is not in the map. */
export async function loadSinceSnooze(sql: Sql, ids: number[]): Promise<Map<number, SinceSnooze>> {
  if (ids.length === 0) return new Map();
  const rows = await sql`
    SELECT s.entity_id, sum(s.after)::int AS mentions, count(*) FILTER (WHERE s.first_at > s.snooze_at)::int AS new_outlets
    FROM (
      SELECT ae.entity_id, e.snooze_at, min(COALESCE(a.published_at, a.first_seen_at)) AS first_at,
             count(*) FILTER (WHERE COALESCE(a.published_at, a.first_seen_at) > e.snooze_at) AS after
      FROM article_entities ae
      JOIN articles a ON a.id = ae.article_id
      JOIN entities e ON e.id = ae.entity_id
      WHERE ae.entity_id = ANY(${ids}::bigint[])
      GROUP BY ae.entity_id, e.snooze_at, a.source_name
    ) s
    GROUP BY s.entity_id`;
  return new Map(rows.map((row) => [Number(row.entity_id), { mentions: Number(row.mentions), newOutlets: Number(row.new_outlets) }]));
}
