import { anchorRank, firstAnchorRank, type EmergingAnchor, type EmergingItem, type EmergingResponse } from "../emerging-types";
import { isMatchableName } from "../candidate-match";
import type { Sql, SqlRow } from "./db";
import { ValidationError, type EntityRole } from "./entity-admin";
import { loadRoleMap } from "./graph";

const DEFAULT_DAYS = 7;
const MAX_DAYS = 30;
const MAX_ITEMS = 200;
const MAX_ROWS_PER_KIND = 500;
const MAX_ANCHORS = 3;
const MAX_SAMPLE_TITLES = 3;
const DAY_MS = 24 * 3600 * 1000;

/** Pure. null -> default; otherwise a whole number 1..30 or ValidationError. */
export function parseDays(raw: string | null): number {
  if (raw === null) return DEFAULT_DAYS;
  if (!/^\d+$/.test(raw)) throw new ValidationError(`days must be a whole number 1..${MAX_DAYS}`);
  const days = Number(raw);
  if (days < 1 || days > MAX_DAYS) throw new ValidationError(`days must be a whole number 1..${MAX_DAYS}`);
  return days;
}

function toIso(value: unknown): string {
  return value instanceof Date ? value.toISOString() : new Date(value as string).toISOString();
}

function toStrings(value: unknown): string[] {
  return Array.isArray(value) ? (value as string[]) : [];
}

/** Pure. Rows are (subject key, article id, anchor entity). Counts distinct
 * articles per (subject, anchor), keeps famous/anchor roles, top 3 by count. */
export function rankAnchors(
  links: { subject: string; articleId: string; anchorId: string; anchorName: string; anchorType: string }[],
  roleById: Map<string, EntityRole>,
): Map<string, EmergingAnchor[]> {
  const articles = new Map<string, { anchor: EmergingAnchor; seen: Set<string> }>();
  for (const link of links) {
    const role = roleById.get(link.anchorId);
    if (role !== "famous" && role !== "anchor") continue;
    const pairKey = `${link.subject}|${link.anchorId}`;
    const entry = articles.get(pairKey) ?? {
      anchor: { id: link.anchorId, name: link.anchorName, type: link.anchorType, articleCount: 0 },
      seen: new Set<string>(),
    };
    entry.seen.add(link.articleId);
    entry.anchor.articleCount = entry.seen.size;
    articles.set(pairKey, entry);
  }
  const bySubject = new Map<string, EmergingAnchor[]>();
  for (const [pairKey, entry] of articles) {
    const subject = pairKey.slice(0, pairKey.indexOf("|"));
    bySubject.set(subject, [...(bySubject.get(subject) ?? []), entry.anchor]);
  }
  for (const [subject, anchors] of bySubject) {
    anchors.sort((a, b) => anchorRank(a.type) - anchorRank(b.type) || b.articleCount - a.articleCount || a.name.localeCompare(b.name));
    bySubject.set(subject, anchors.slice(0, MAX_ANCHORS));
  }
  return bySubject;
}

/** Pure. By first anchor rank (people/companies, other, places, none), then newest, then most mentioned; capped. */
export function sortAndCap(items: EmergingItem[]): EmergingItem[] {
  return [...items]
    .sort(
      (a, b) =>
        firstAnchorRank(a.anchors) - firstAnchorRank(b.anchors) ||
        b.firstSeenAt.localeCompare(a.firstSeenAt) ||
        b.mentions - a.mentions ||
        a.key.localeCompare(b.key),
    )
    .slice(0, MAX_ITEMS);
}

export interface EmergingInput {
  candidateRows: SqlRow[]; // emg_cand_* columns
  candidateLinkRows: SqlRow[]; // emg_link_title, emg_link_article, anchor columns
  entityRows: SqlRow[]; // emg_ent_* columns
  entityLinkRows: SqlRow[]; // emg_ent_id, emg_link_article, anchor columns
  titleLinkRows: SqlRow[]; // emg_url_title, emg_url: one article link per candidate sample title
}

/** Pure. One link per title, "" when the title has no stored article. */
function linksFor(titles: string[], urlByTitle: Map<string, string>): string[] {
  return titles.map((title) => urlByTitle.get(title) ?? "");
}

/** Pure. roleById must cover entityRows and every anchor id in the link rows. */
export function assembleEmerging(
  input: EmergingInput,
  roleById: Map<string, EntityRole>,
  days: number,
  now: Date,
): EmergingResponse {
  const candidateAnchors = rankAnchors(
    input.candidateRows.flatMap((cand) =>
      toStrings(cand.sample_titles).flatMap((title) =>
        input.candidateLinkRows
          .filter((link) => String(link.emg_link_title) === title)
          .map((link) => ({
            subject: `cand:${String(cand.name_norm)}`,
            articleId: String(link.emg_link_article),
            anchorId: String(link.id),
            anchorName: String(link.canonical_name),
            anchorType: String(link.type),
          })),
      ),
    ),
    roleById,
  );
  const entityAnchors = rankAnchors(
    input.entityLinkRows.map((link) => ({
      subject: String(link.emg_ent_id),
      articleId: String(link.emg_link_article),
      anchorId: String(link.id),
      anchorName: String(link.canonical_name),
      anchorType: String(link.type),
    })),
    roleById,
  );
  const urlByTitle = new Map(input.titleLinkRows.map((row) => [String(row.emg_url_title), String(row.emg_url)]));
  const items: EmergingItem[] = [];
  for (const cand of input.candidateRows) {
    // Same name hygiene as the Newsfeed: no HTML codes, no lowercase-only or one-letter names.
    const name = String(cand.display_name).replace(/[\s\-–—|:]+$/u, "");
    if (!isMatchableName(name)) continue;
    const key = `cand:${String(cand.name_norm)}`;
    const titles = toStrings(cand.sample_titles).slice(0, MAX_SAMPLE_TITLES);
    items.push({
      key,
      kind: "candidate",
      name,
      type: String(cand.type_hint),
      firstSeenAt: toIso(cand.first_seen_at),
      mentions: Number(cand.mention_count),
      anchors: candidateAnchors.get(key) ?? [],
      sampleTitles: titles,
      links: linksFor(titles, urlByTitle),
      context: toStrings(cand.contexts)[0] ?? null,
    });
  }
  for (const ent of input.entityRows) {
    const key = String(ent.id);
    if (roleById.get(key) !== "satellite") continue;
    items.push({
      key,
      kind: "entity",
      name: String(ent.canonical_name),
      type: String(ent.type),
      firstSeenAt: toIso(ent.first_seen_at),
      mentions: Number(ent.emg_mentions),
      anchors: entityAnchors.get(key) ?? [],
      sampleTitles: toStrings(ent.emg_titles).slice(0, MAX_SAMPLE_TITLES),
      links: toStrings(ent.emg_links).slice(0, MAX_SAMPLE_TITLES),
      context: null,
    });
  }
  return { items: sortAndCap(items), days, generatedAt: now.toISOString() };
}

// sample_titles are the raw titles of the articles that produced the sighting
// (entity-ingest rollupCandidate), so an exact title match finds those articles.
// With `ai`, only candidates linked to an AI article (candidate_articles), and
// their mention count and sample titles come from their AI articles only.
async function loadCandidates(sql: Sql, since: string, ai: boolean): Promise<SqlRow[]> {
  return sql`
    SELECT name_norm, display_name, type_hint, first_seen_at, contexts,
      CASE WHEN ${ai}::boolean THEN (
        SELECT COUNT(*) FROM candidate_articles ca JOIN articles a ON a.id = ca.article_id
        WHERE ca.name_norm = c.name_norm AND a.is_ai IS TRUE)
      ELSE mention_count END AS mention_count,
      CASE WHEN ${ai}::boolean THEN ARRAY(
        SELECT a.title FROM candidate_articles ca JOIN articles a ON a.id = ca.article_id
        WHERE ca.name_norm = c.name_norm AND a.is_ai IS TRUE
        ORDER BY a.first_seen_at DESC LIMIT ${MAX_SAMPLE_TITLES})
      ELSE sample_titles END AS sample_titles
    FROM entity_candidates c
    WHERE first_seen_at >= ${since}::timestamptz
      AND NOT EXISTS (
        SELECT 1 FROM entities d
        WHERE d.status = 'dismissed' AND lower(d.canonical_name) = lower(c.display_name))
      AND (${ai}::boolean IS FALSE OR EXISTS (
        SELECT 1 FROM candidate_articles ca JOIN articles a ON a.id = ca.article_id
        WHERE ca.name_norm = c.name_norm AND a.is_ai IS TRUE))
    ORDER BY first_seen_at DESC
    LIMIT ${MAX_ROWS_PER_KIND}`;
}

// With `ai`, anchors and links come from AI articles only.
async function loadCandidateLinks(sql: Sql, titles: string[], since: string, ai: boolean): Promise<SqlRow[]> {
  if (titles.length === 0) return [];
  return sql`
    SELECT a.title AS emg_link_title, a.id AS emg_link_article,
           t.id, t.canonical_name, t.type, t.aliases, t.fame
    FROM articles a
    JOIN article_entities ae ON ae.article_id = a.id
    JOIN entities t ON t.id = ae.entity_id AND t.status = 'tracked'
    WHERE a.title = ANY(${titles}::text[])
      AND COALESCE(a.published_at, a.first_seen_at) >= ${since}::timestamptz
      AND (${ai}::boolean IS FALSE OR a.is_ai IS TRUE)`;
}

async function loadTitleLinks(sql: Sql, titles: string[], ai: boolean): Promise<SqlRow[]> {
  if (titles.length === 0) return [];
  return sql`
    SELECT DISTINCT ON (title) title AS emg_url_title, link AS emg_url
    FROM articles
    WHERE title = ANY(${titles}::text[]) AND (${ai}::boolean IS FALSE OR is_ai IS TRUE)
    ORDER BY title, first_seen_at DESC`;
}

/** With `ai`, only entities named in an AI article, and their mention
 * count, sample titles and links come from AI articles. */
async function loadEntities(sql: Sql, since: string, ai: boolean): Promise<SqlRow[]> {
  return sql`
    SELECT e.id, e.canonical_name, e.type, e.aliases, e.fame, e.first_seen_at,
      (SELECT COUNT(*) FROM article_entities m JOIN articles ma ON ma.id = m.article_id
       WHERE m.entity_id = e.id AND (${ai}::boolean IS FALSE OR ma.is_ai IS TRUE)) AS emg_mentions,
      ARRAY(
        SELECT s.title FROM article_entities sae JOIN articles s ON s.id = sae.article_id
        WHERE sae.entity_id = e.id AND (${ai}::boolean IS FALSE OR s.is_ai IS TRUE) ORDER BY s.first_seen_at DESC LIMIT ${MAX_SAMPLE_TITLES}
      ) AS emg_titles,
      ARRAY(
        SELECT s.link FROM article_entities sae JOIN articles s ON s.id = sae.article_id
        WHERE sae.entity_id = e.id AND (${ai}::boolean IS FALSE OR s.is_ai IS TRUE) ORDER BY s.first_seen_at DESC LIMIT ${MAX_SAMPLE_TITLES}
      ) AS emg_links
    FROM entities e
    WHERE e.first_seen_at >= ${since}::timestamptz AND e.status <> 'dismissed'
      AND (${ai}::boolean IS FALSE OR EXISTS (
        SELECT 1 FROM article_entities x JOIN articles xa ON xa.id = x.article_id
        WHERE x.entity_id = e.id AND xa.is_ai IS TRUE))
    ORDER BY e.first_seen_at DESC
    LIMIT ${MAX_ROWS_PER_KIND}`;
}

// With `ai`, anchors come from AI articles only.
async function loadEntityLinks(sql: Sql, ids: string[], ai: boolean): Promise<SqlRow[]> {
  if (ids.length === 0) return [];
  return sql`
    SELECT ne.entity_id AS emg_ent_id, ne.article_id AS emg_link_article,
           t.id, t.canonical_name, t.type, t.aliases, t.fame
    FROM article_entities ne
    JOIN article_entities te ON te.article_id = ne.article_id AND te.entity_id <> ne.entity_id
    JOIN entities t ON t.id = te.entity_id AND t.status = 'tracked'
    WHERE ne.entity_id = ANY(${ids}::bigint[])
      AND (${ai}::boolean IS FALSE OR EXISTS (
        SELECT 1 FROM articles a WHERE a.id = ne.article_id AND a.is_ai IS TRUE))`;
}

function uniqueById(rows: SqlRow[]): SqlRow[] {
  return [...new Map(rows.map((row) => [String(row.id), row])).values()];
}

/** With `ai`, names, anchors, sample titles, links and mention counts all
 * come from AI articles only. */
export async function loadEmerging(sql: Sql, days: number, now: Date, ai: boolean): Promise<EmergingResponse> {
  const since = new Date(now.getTime() - days * DAY_MS).toISOString();
  const candidateRows = await loadCandidates(sql, since, ai);
  const titles = [...new Set(candidateRows.flatMap((row) => toStrings(row.sample_titles)))];
  const candidateLinkRows = await loadCandidateLinks(sql, titles, since, ai);
  const titleLinkRows = await loadTitleLinks(sql, titles, ai);
  const entityRows = await loadEntities(sql, since, ai);
  const entityLinkRows = await loadEntityLinks(sql, entityRows.map((row) => String(row.id)), ai);
  const roleById = await loadRoleMap(sql, uniqueById([...entityRows, ...candidateLinkRows, ...entityLinkRows]));
  return assembleEmerging({ candidateRows, candidateLinkRows, entityRows, entityLinkRows, titleLinkRows }, roleById, days, now);
}
