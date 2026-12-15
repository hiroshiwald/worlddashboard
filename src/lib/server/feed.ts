import type { Sql, SqlRow } from "./db";
import { attachEntityRoles, type EntityRole } from "./entity-admin";
import { getLastIngestAt } from "./tick";
import { buildMergeGroups, type MergeEntity } from "../soft-merge";
import { buildCandidateMatcher, carriesOwnName, foldText, isMatchableName, matchKey, publisherSuffix, stripPublisherSuffix, type CandidateMatcher } from "../candidate-match";
import { parseScope, type Scope } from "../ai/scope";
import { sourceActor } from "../source-actor";

export class FeedParamError extends Error {}

export interface FeedEntity {
  id: string;
  name: string;
  type: string;
  status: "candidate" | "tracked" | "dismissed";
  role: EntityRole;
  firstSeenAt: string;
}

/** An untracked name (entity_candidates row) whose name appears in the
 * article's title or summary. Matched at read time; see candidate-match.ts. */
export interface FeedCandidate {
  nameNorm: string;
  name: string;
  typeHint: string;
  firstSeenAt: string;
  mentionCount: number;
}

export interface FeedArticle {
  id: string;
  title: string;
  link: string;
  sourceName: string;
  sourceCategory: string;
  firstSeenAt: string;
  publishedAt: string | null;
  titleEn: string | null;
  entities: FeedEntity[];
  candidates: FeedCandidate[];
}

export interface FeedResponse {
  items: FeedArticle[];
  nextCursor: string | null;
  lastIngestAt: string | null;
}

export interface Cursor {
  firstSeenAt: string;
  id: string;
}

export interface FeedParams {
  limit: number;
  before: Cursor | null;
  after: Cursor | null;
  /** Trimmed search text, 2..MAX_QUERY_LEN chars; null when not searching. */
  q: string | null;
  /** "ai" keeps only articles tagged is_ai, in every query below. */
  scope: Scope;
}

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;
const MIN_QUERY_LEN = 2;
const MAX_QUERY_LEN = 100;
const ENTITY_STATUSES = new Set(["candidate", "tracked", "dismissed"]);
// Candidates seen up to this long before the page's oldest article can match it.
const CANDIDATE_PAD_MS = 3 * 24 * 60 * 60 * 1000;
const MAX_CANDIDATES = 3000;

export function encodeCursor(cursor: Cursor): string {
  return Buffer.from(`${cursor.firstSeenAt}|${cursor.id}`, "utf8").toString("base64url");
}

/** Throws FeedParamError on anything that is not a base64url "<ISO>|<digits>". */
export function decodeCursor(raw: string): Cursor {
  const parts = Buffer.from(raw, "base64url").toString("utf8").split("|");
  if (parts.length !== 2) throw new FeedParamError("invalid cursor");
  const [firstSeenAt, id] = parts;
  const parsed = new Date(firstSeenAt);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString() !== firstSeenAt) {
    throw new FeedParamError("invalid cursor");
  }
  if (!/^\d{1,18}$/.test(id)) throw new FeedParamError("invalid cursor");
  return { firstSeenAt, id };
}

function parseLimit(raw: string | null): number {
  if (raw === null) return DEFAULT_LIMIT;
  if (!/^\d+$/.test(raw)) throw new FeedParamError("limit must be an integer");
  const limit = Number(raw);
  if (limit < 1 || limit > MAX_LIMIT) throw new FeedParamError(`limit must be between 1 and ${MAX_LIMIT}`);
  return limit;
}

function parseQuery(raw: string | null): string | null {
  if (raw === null) return null;
  const q = raw.trim();
  if (q.length < MIN_QUERY_LEN || q.length > MAX_QUERY_LEN) {
    throw new FeedParamError(`q must be ${MIN_QUERY_LEN} to ${MAX_QUERY_LEN} characters`);
  }
  return q;
}

/** Escapes LIKE wildcards so user text matches literally (backslash is
 * Postgres' default LIKE escape), then wraps it for substring matching. */
export function toLikePattern(q: string): string {
  return `%${q.replace(/[\\%_]/g, "\\$&")}%`;
}

export function parseFeedParams(params: URLSearchParams): FeedParams {
  const limit = parseLimit(params.get("limit"));
  const beforeRaw = params.get("before");
  const afterRaw = params.get("after");
  if (beforeRaw !== null && afterRaw !== null) {
    throw new FeedParamError("before and after cannot be combined");
  }
  const q = parseQuery(params.get("q"));
  if (q !== null && afterRaw !== null) throw new FeedParamError("q cannot be combined with after");
  return {
    limit,
    before: beforeRaw === null ? null : decodeCursor(beforeRaw),
    after: afterRaw === null ? null : decodeCursor(afterRaw),
    q,
    scope: parseScope(params),
  };
}

function toIso(value: unknown): string {
  return value instanceof Date ? value.toISOString() : new Date(value as string).toISOString();
}

/** "tracked" in the Newsfeed means the operator followed it. A row the
 * system knows (status 'tracked') but nobody followed reads as untracked. */
function feedStatus(status: string, followed: unknown): FeedEntity["status"] {
  if (typeof followed !== "boolean") throw new Error("feed: entities.followed missing; run migration 011");
  if (followed) return "tracked";
  if (status === "dismissed") return "dismissed";
  return "candidate";
}

export function toFeedEntity(row: SqlRow, role: EntityRole): FeedEntity {
  const status = String(row.status);
  if (!ENTITY_STATUSES.has(status)) throw new Error(`feed: unexpected entity status "${status}"`);
  return {
    id: String(row.entity_id),
    name: String(row.canonical_name),
    type: String(row.type),
    status: feedStatus(status, row.followed),
    role,
    firstSeenAt: toIso(row.entity_first_seen_at),
  };
}

export function toFeedArticle(row: SqlRow, entities: FeedEntity[], candidates: FeedCandidate[] = []): FeedArticle {
  return {
    id: String(row.id),
    title: String(row.title),
    link: String(row.link),
    sourceName: String(row.source_name),
    sourceCategory: String(row.source_category),
    firstSeenAt: toIso(row.first_seen_at),
    publishedAt: row.published_at == null ? null : toIso(row.published_at),
    titleEn: row.title_en == null ? null : String(row.title_en),
    entities,
    candidates,
  };
}

export function toFeedCandidate(row: SqlRow): FeedCandidate & { displayName: string } {
  const name = String(row.display_name);
  return {
    nameNorm: String(row.name_norm),
    name,
    displayName: name,
    typeHint: String(row.type_hint),
    firstSeenAt: toIso(row.first_seen_at),
    mentionCount: Number(row.mention_count),
  };
}

/** Title (publisher suffix removed) plus summary: the text names are matched in. */
function articleText(row: SqlRow): string {
  return `${stripPublisherSuffix(String(row.title))}\n${row.summary == null ? "" : String(row.summary)}`;
}

/** The source's own name and the title's publisher suffix are not news content. */
function publisherNames(row: SqlRow): Set<string> {
  const names = new Set([foldText(String(row.source_name))]);
  const publisher = publisherSuffix(String(row.title));
  if (publisher !== null) names.add(foldText(publisher));
  return names;
}

type MatchableCandidate = FeedCandidate & { displayName: string };

/** Pure. Raw article title -> candidates that list it in sample_titles. Links
 * names the text matcher misses ("Lionfish UUVs" vs "Lionfish UUV", "HII"). */
export function buildTitleIndex(candidateRows: SqlRow[]): Map<string, MatchableCandidate[]> {
  const index = new Map<string, MatchableCandidate[]>();
  for (const row of candidateRows) {
    if (!Array.isArray(row.sample_titles)) continue;
    const candidate = toFeedCandidate(row);
    for (const title of row.sample_titles as unknown[]) {
      if (typeof title !== "string") continue;
      const list = index.get(title) ?? [];
      list.push(candidate);
      index.set(title, list);
    }
  }
  return index;
}

/** Pure. Candidates whose name is in the title (publisher suffix removed) or
 * summary, or who list the article's raw title in sample_titles, minus names
 * already linked as entities and the source's own name. One per nameNorm. */
export function matchArticleCandidates(
  row: SqlRow,
  entities: FeedEntity[],
  matcher: CandidateMatcher<MatchableCandidate>,
  titleIndex: Map<string, MatchableCandidate[]> = new Map(),
): FeedCandidate[] {
  const exclude = publisherNames(row);
  for (const entity of entities) exclude.add(foldText(entity.name));
  const byNorm = new Map<string, MatchableCandidate>();
  const linked = titleIndex.get(String(row.title)) ?? [];
  for (const candidate of [...matcher.match(articleText(row), exclude), ...linked]) {
    if (exclude.has(foldText(candidate.displayName))) continue;
    if (!byNorm.has(candidate.nameNorm)) byNorm.set(candidate.nameNorm, candidate);
  }
  return [...byNorm.values()].map(({ displayName: _unused, ...candidate }) => candidate);
}

/** One matchable name form (canonical name or alias) of a tracked entity. */
export interface TrackedName {
  nameNorm: string;
  displayName: string;
  row: SqlRow;
}

/** Each alias that carries the canonical name (carriesOwnName). Text
 * matching has no context, so a nickname ("The Answer" for Allen Iverson) is
 * left out; ingest still uses every alias. */
function ownAliases(row: SqlRow): string[] {
  const canonical = String(row.canonical_name);
  const aliases = Array.isArray(row.aliases) ? (row.aliases as string[]) : [];
  return aliases.filter((alias) => carriesOwnName(alias, canonical));
}

/** A merged row's own id is member_id; entity_id is its main's. */
function byOwnId(a: SqlRow, b: SqlRow): number {
  return Number(a.member_id ?? a.entity_id) - Number(b.member_id ?? b.entity_id);
}

/** [name, id of the entity it counts for], in the order ingest's registry
 * gives names out (buildRegistryIndex): merged entities' own names (the
 * owner's Combine), then canonical names, then aliases by id. So "Paris" is
 * Paris, not an alias of Paris Saint-Germain, and "Amazon" is Amazon, not an
 * alias of Amazon River. Matchable names only. */
function namesInLookupOrder(entityRows: SqlRow[], mergedRows: SqlRow[]): [string, string][] {
  const merged = [...mergedRows].sort(byOwnId);
  const tracked = [...entityRows].sort(byOwnId);
  const pairs: [string, string][] = [];
  for (const row of [...merged, ...tracked]) pairs.push([String(row.canonical_name), String(row.entity_id)]);
  for (const row of [...merged, ...tracked].sort(byOwnId)) {
    for (const alias of ownAliases(row)) pairs.push([alias, String(row.entity_id)]);
  }
  return pairs.filter(([name]) => isMatchableName(name));
}

/** Pure. One entry per name, for the first entity that claims it
 * (namesInLookupOrder); a merged entity's names (mergedRows: entity_id is the
 * main's, member_id its own) count for its main. A bare surname matches only
 * when it is listed as an alias; no surname is derived. */
export function buildTrackedMatcher(entityRows: SqlRow[], mergedRows: SqlRow[] = []): CandidateMatcher<TrackedName> {
  const owners = new Map(entityRows.map((row) => [String(row.entity_id), row]));
  const claimed = new Set<string>();
  const names: TrackedName[] = [];
  for (const [name, id] of namesInLookupOrder(entityRows, mergedRows)) {
    const owner = owners.get(id);
    const key = matchKey(name);
    if (owner === undefined || claimed.has(key)) continue;
    claimed.add(key);
    names.push({ nameNorm: foldText(name), displayName: name, row: owner });
  }
  return buildCandidateMatcher(names);
}

/** Pure. Tracked entity rows named in the article's title or summary, one per
 * entity id, in order of first match. Same guards as candidate matching. */
export function matchTrackedEntities(row: SqlRow, matcher: CandidateMatcher<TrackedName>): SqlRow[] {
  const byId = new Map<string, SqlRow>();
  for (const found of matcher.match(articleText(row), publisherNames(row))) {
    byId.set(String(found.row.entity_id), found.row);
  }
  return [...byId.values()];
}

/** Pure. Tracked rows by folded canonical name, then by folded alias where
 * no canonical name holds it. */
export function indexTrackedNames(entityRows: SqlRow[]): Map<string, SqlRow> {
  const byName = new Map<string, SqlRow>();
  for (const row of entityRows) byName.set(foldText(String(row.canonical_name)), row);
  for (const row of entityRows) {
    const aliases = Array.isArray(row.aliases) ? (row.aliases as string[]) : [];
    for (const alias of aliases) {
      if (!byName.has(foldText(alias))) byName.set(foldText(alias), row);
    }
  }
  return byName;
}

/** Pure. The tracked entity named like the row's first-party actor
 * (source-actor.ts), which the title need not name; none for a news outlet. */
export function matchActorEntity(row: SqlRow, byName: Map<string, SqlRow>): SqlRow[] {
  const actor = sourceActor(String(row.source_name));
  if (actor === null) return [];
  const found = byName.get(foldText(actor));
  if (found === undefined) return [];
  return [found];
}

/** Groups entity rows by article id, preserving row order. */
export function groupEntitiesByArticle(
  rows: SqlRow[],
  roleById: Map<string, EntityRole>,
): Map<string, FeedEntity[]> {
  const grouped = new Map<string, FeedEntity[]>();
  for (const row of rows) {
    const entity = toFeedEntity(row, roleById.get(String(row.entity_id)) ?? "satellite");
    const key = String(row.article_id);
    const list = grouped.get(key) ?? [];
    list.push(entity);
    grouped.set(key, list);
  }
  return grouped;
}

/** Search page, newest first, optional `before` cursor. Case-insensitive
 * substring (ILIKE) on title, title_en, summary and the names/aliases of
 * linked entities. ILIKE rather than full text: names and partial words must
 * match literally, with no stemming or stop words. */
async function searchArticlePage(sql: Sql, q: string, params: FeedParams): Promise<SqlRow[]> {
  const pattern = toLikePattern(q);
  const ai = params.scope === "ai";
  const seenAt = params.before ? params.before.firstSeenAt : null;
  const id = params.before ? params.before.id : null;
  // Two id lookups joined by UNION, not one OR: the text arm can use the
  // trigram indexes (migration 012); the entity arm starts from the small
  // entities table and uses article_entities_entity_idx.
  return sql`WITH hits AS (
      SELECT id FROM articles WHERE title ILIKE ${pattern} OR title_en ILIKE ${pattern} OR summary ILIKE ${pattern}
      UNION
      SELECT ae.article_id FROM entities e JOIN article_entities ae ON ae.entity_id = e.id
      WHERE e.canonical_name ILIKE ${pattern} OR EXISTS (SELECT 1 FROM unnest(e.aliases) alias WHERE alias ILIKE ${pattern})
    )
    SELECT a.id, a.title, a.link, a.source_name, a.source_category, a.first_seen_at, a.published_at, a.title_en, a.summary
    FROM articles a
    WHERE a.id IN (SELECT id FROM hits)
      AND (${ai}::boolean IS FALSE OR a.is_ai IS TRUE)
      AND (${seenAt}::timestamptz IS NULL OR (a.first_seen_at, a.id) < (${seenAt}::timestamptz, ${id}::bigint))
    ORDER BY a.first_seen_at DESC, a.id DESC LIMIT ${params.limit + 1}`;
}

/** Fetches limit+1 rows so the caller can tell whether another page exists.
 * In AI scope every branch adds is_ai IS TRUE; with ai false that condition
 * folds away, so World plans stay as they were. */
async function loadArticlePage(sql: Sql, params: FeedParams): Promise<SqlRow[]> {
  if (params.q !== null) return searchArticlePage(sql, params.q, params);
  const fetchCount = params.limit + 1;
  const ai = params.scope === "ai";
  if (params.before) {
    const { firstSeenAt, id } = params.before;
    return sql`SELECT id, title, link, source_name, source_category, first_seen_at, published_at, title_en, summary
      FROM articles
      WHERE (first_seen_at, id) < (${firstSeenAt}::timestamptz, ${id}::bigint)
        AND (${ai}::boolean IS FALSE OR is_ai IS TRUE)
      ORDER BY first_seen_at DESC, id DESC LIMIT ${fetchCount}`;
  }
  if (params.after) {
    const { firstSeenAt, id } = params.after;
    // Exactly `limit` rows nearest the cursor (no probe row: trimming would
    // drop the row adjacent to the cursor), flipped to newest first.
    return sql`SELECT * FROM (
        SELECT id, title, link, source_name, source_category, first_seen_at, published_at, title_en, summary
        FROM articles
        WHERE (first_seen_at, id) > (${firstSeenAt}::timestamptz, ${id}::bigint)
          AND (${ai}::boolean IS FALSE OR is_ai IS TRUE)
        ORDER BY first_seen_at ASC, id ASC LIMIT ${params.limit}
      ) newer ORDER BY first_seen_at DESC, id DESC`;
  }
  return sql`SELECT id, title, link, source_name, source_category, first_seen_at, published_at, title_en, summary
    FROM articles WHERE (${ai}::boolean IS FALSE OR is_ai IS TRUE)
    ORDER BY first_seen_at DESC, id DESC LIMIT ${fetchCount}`;
}

async function loadArticleEntities(sql: Sql, articleIds: string[]): Promise<SqlRow[]> {
  if (articleIds.length === 0) return [];
  return sql`SELECT ae.article_id, e.id AS entity_id, e.canonical_name, e.type, e.status, e.followed,
      e.aliases, e.not_aliases, e.fame, e.wiki_title, e.first_seen_at AS entity_first_seen_at
    FROM article_entities ae JOIN entities e ON e.id = ae.entity_id
    WHERE ae.article_id = ANY(${articleIds}::bigint[])
    ORDER BY ae.article_id, e.id`;
}

async function loadTrackedEntities(sql: Sql): Promise<SqlRow[]> {
  return sql`SELECT tn.id AS entity_id, tn.canonical_name, tn.type, tn.status, tn.followed, tn.aliases, tn.not_aliases, tn.fame, tn.wiki_title,
      tn.first_seen_at AS entity_first_seen_at
    FROM entities tn WHERE tn.status = 'tracked'`;
}

/** Names of entities the owner combined into a tracked entity. */
async function loadMergedNames(sql: Sql): Promise<SqlRow[]> {
  return sql`SELECT m.merged_into AS entity_id, m.id AS member_id, m.canonical_name, m.aliases
    FROM entities m JOIN entities main ON main.id = m.merged_into WHERE main.status = 'tracked'`;
}

async function loadCandidates(sql: Sql, pageRows: SqlRow[]): Promise<SqlRow[]> {
  if (pageRows.length === 0) return [];
  let oldest = Infinity;
  for (const row of pageRows) oldest = Math.min(oldest, new Date(toIso(row.first_seen_at)).getTime());
  const since = new Date(oldest - CANDIDATE_PAD_MS).toISOString();
  return sql`SELECT name_norm, display_name, type_hint, first_seen_at, mention_count, sample_titles
    FROM entity_candidates WHERE last_seen_at >= ${since}::timestamptz
    ORDER BY mention_count DESC, name_norm LIMIT ${MAX_CANDIDATES}`;
}

async function loadRoles(sql: Sql, entityRows: SqlRow[]): Promise<Map<string, EntityRole>> {
  const distinct = new Map<string, SqlRow>();
  for (const row of entityRows) distinct.set(String(row.entity_id), row);
  const inputs = [...distinct.values()].map((row) => ({
    id: Number(row.entity_id),
    canonicalName: String(row.canonical_name),
    type: String(row.type),
    aliases: Array.isArray(row.aliases) ? (row.aliases as string[]) : [],
    fame: String(row.fame),
  }));
  const classified = await attachEntityRoles(sql, inputs);
  return new Map(classified.map((e) => [String(e.id), e.role]));
}

/** Trims the probe row. Plain and `before` pages get a nextCursor when the
 * probe row exists; an `after` page (polling) never does. */
export function paginate(
  rows: SqlRow[],
  params: FeedParams,
): { pageRows: SqlRow[]; nextCursor: string | null } {
  const pageRows = rows.slice(0, params.limit);
  const last = pageRows[pageRows.length - 1];
  if (params.after || rows.length <= params.limit || !last) return { pageRows, nextCursor: null };
  return { pageRows, nextCursor: encodeCursor({ firstSeenAt: toIso(last.first_seen_at), id: String(last.id) }) };
}

/** Pure. Merge-group input for one entity row; no mention count is loaded. */
function toMergeEntity(row: SqlRow): MergeEntity {
  return {
    id: String(row.entity_id),
    name: String(row.canonical_name),
    type: String(row.type),
    aliases: Array.isArray(row.aliases) ? (row.aliases as string[]) : [],
    wikiTitle: row.wiki_title == null ? null : String(row.wiki_title),
    notAliases: Array.isArray(row.not_aliases) ? row.not_aliases.map(String) : [],
    mentions: 0,
  };
}

/** Pure. Replaces each article-entity row by its merge group's canonical row
 * (from allRows) and dedupes per article. The shown row is followed if any
 * member of its group is followed. */
export function mergeArticleRows(articleRows: SqlRow[], allRows: SqlRow[]): SqlRow[] {
  const rowById = new Map(allRows.map((row) => [String(row.entity_id), row]));
  const groups = buildMergeGroups([...rowById.values()].map(toMergeEntity));
  const shownById = new Map<string, SqlRow>();
  for (const group of groups) {
    const canonical = rowById.get(group.canonicalId) as SqlRow;
    const followed = group.memberIds.some((id) => rowById.get(id)?.followed === true);
    const shown = { ...canonical, followed: followed || canonical.followed };
    for (const id of group.memberIds) shownById.set(id, shown);
  }
  const seen = new Set<string>();
  const merged: SqlRow[] = [];
  for (const row of articleRows) {
    const shown = shownById.get(String(row.entity_id)) ?? row;
    const key = `${String(row.article_id)}|${String(shown.entity_id)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push({ ...shown, article_id: row.article_id });
  }
  return merged;
}

/** Per article: ingest-linked entities, plus tracked entities that ingest did
 * not link (the source's actor, and names in the text), merged by group and
 * deduped. Roles are classified once, on the entities shown. */
async function buildArticleEntities(sql: Sql, pageRows: SqlRow[]): Promise<Map<string, FeedEntity[]>> {
  const [linkedRows, trackedRows, mergedRows] = await Promise.all([
    loadArticleEntities(sql, pageRows.map((r) => String(r.id))),
    loadTrackedEntities(sql),
    loadMergedNames(sql),
  ]);
  const trackedMatcher = buildTrackedMatcher(trackedRows, mergedRows);
  const byName = indexTrackedNames(trackedRows);
  const extraRows = pageRows.flatMap((row) =>
    [...matchActorEntity(row, byName), ...matchTrackedEntities(row, trackedMatcher)].map((entity) => ({ ...entity, article_id: row.id })),
  );
  const shownRows = mergeArticleRows([...linkedRows, ...extraRows], [...linkedRows, ...trackedRows]);
  const roleById = await loadRoles(sql, shownRows);
  return groupEntitiesByArticle(shownRows, roleById);
}

export async function loadFeed(sql: Sql, params: FeedParams): Promise<FeedResponse> {
  const [rows, lastIngest] = await Promise.all([loadArticlePage(sql, params), getLastIngestAt(sql)]);
  const { pageRows, nextCursor } = paginate(rows, params);
  const [byArticle, candidateRows] = await Promise.all([buildArticleEntities(sql, pageRows), loadCandidates(sql, pageRows)]);
  const matcher = buildCandidateMatcher(candidateRows.map(toFeedCandidate));
  const titleIndex = buildTitleIndex(candidateRows);
  const items = pageRows.map((row) => {
    const entities = byArticle.get(String(row.id)) ?? [];
    return toFeedArticle(row, entities, matchArticleCandidates(row, entities, matcher, titleIndex));
  });
  return {
    items,
    nextCursor,
    lastIngestAt: lastIngest ? lastIngest.toISOString() : null,
  };
}
