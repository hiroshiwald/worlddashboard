import type { Sql, SqlRow } from "./db";
import { foldText } from "../candidate-match";

// The owner's decisions on names (docs/entities-spec.md). entities.attention
// is the level. status and followed are derived from it for the other tabs,
// and are written only through levelColumns.

export const LEVELS = ["priority", "watch", "snooze", "ignore"] as const;
export type Level = (typeof LEVELS)[number];

export function isLevel(value: unknown): value is Level {
  return typeof value === "string" && (LEVELS as readonly string[]).includes(value);
}

export interface LevelColumns {
  status: "tracked" | "dismissed";
  followed: boolean;
}

/** Pure. A merged entity is hidden from the other tabs like an ignored one,
 * and only an unmerged Priority or Watch name counts as followed. */
export function levelColumns(attention: Level | null, mergedInto: number | null): LevelColumns {
  const merged = mergedInto !== null;
  if (attention === "ignore" || merged) return { status: "dismissed", followed: false };
  return { status: "tracked", followed: attention === "priority" || attention === "watch" };
}

function toMergedInto(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  return Number(value);
}

/** The snooze clock of a name: when its snooze started, and when it came back. */
export interface SnoozeDates {
  snoozeAt: string | null;
  returnedAt: string | null;
}

function isoOrNull(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  return new Date(value as string | Date).toISOString();
}

function datesOf(row: SqlRow): SnoozeDates {
  return { snoozeAt: isoOrNull(row.snooze_at), returnedAt: isoOrNull(row.returned_at) };
}

/** Sets the level and its derived columns. Snooze starts the snooze clock
 * and clears an earlier return. `restore` (an Undo) writes the snooze dates
 * from before the change instead. Returns those dates from before this
 * change, for an Undo, or null when no entity has the id. */
export async function setLevel(
  sql: Sql, id: number, attention: Level | null, now: Date, restore: SnoozeDates | null = null,
): Promise<SnoozeDates | null> {
  const rows = await sql`SELECT merged_into, snooze_at, returned_at FROM entities WHERE id = ${id}`;
  if (rows.length === 0) return null;
  const cols = levelColumns(attention, toMergedInto(rows[0].merged_into));
  const snooze = attention === "snooze";
  const restoring = restore !== null;
  let restored: SnoozeDates = { snoozeAt: null, returnedAt: null };
  if (restore !== null) restored = restore;
  await sql`
    UPDATE entities SET
      attention = ${attention},
      status = ${cols.status},
      followed = ${cols.followed},
      snooze_at = CASE WHEN ${restoring}::boolean THEN ${restored.snoozeAt}::timestamptz
        WHEN ${snooze}::boolean THEN ${now.toISOString()}::timestamptz ELSE snooze_at END,
      returned_at = CASE WHEN ${restoring}::boolean THEN ${restored.returnedAt}::timestamptz
        WHEN ${snooze}::boolean THEN NULL ELSE returned_at END
    WHERE id = ${id}
  `;
  return datesOf(rows[0]);
}

export const SNOOZE_DAYS = 7;
export const SNOOZE_NEW_OUTLETS = 3;

/** Ends each snooze that is 7 days old, or that 3 new outlets have broken:
 * outlets whose first mention of the entity came after snooze_at. The name
 * returns to To review with returned_at set. status and followed need no
 * write: levelColumns gives the same columns for snooze and no level.
 * Returns the number of names woken. */
export async function wakeSnoozed(sql: Sql, now: Date): Promise<number> {
  const nowIso = now.toISOString();
  const rows = await sql`
    UPDATE entities e SET attention = NULL, returned_at = ${nowIso}::timestamptz
    WHERE e.attention = 'snooze' AND (
      e.snooze_at IS NULL
      OR e.snooze_at <= ${nowIso}::timestamptz - make_interval(days => ${SNOOZE_DAYS})
      OR (
        SELECT count(*) FROM (
          SELECT a.source_name
          FROM article_entities ae JOIN articles a ON a.id = ae.article_id
          WHERE ae.entity_id = e.id
          GROUP BY a.source_name
          HAVING min(COALESCE(a.published_at, a.first_seen_at)) > e.snooze_at
        ) AS fresh
      ) >= ${SNOOZE_NEW_OUTLETS}
    )
    RETURNING e.id
  `;
  return rows.length;
}

// ---- Combine, Separate and No (spec 3.2, 3.3) ----

/** An entity id from a request body: a positive safe integer. */
export function isEntityId(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

/** The most names one Combine may fold into a main. */
export const MAX_COMBINE = 50;

export type NameError = { ok: false; status: 404 | 409; error: string };
export type NameResult = { ok: true } | NameError;
/** A combine also gives the main's level before and after, and its snooze
 * dates, for its Undo. A combine never writes the dates. */
export type CombineResult =
  | { ok: true; previousLevel: Level | null; level: Level | null; previousDates: SnoozeDates }
  | NameError;

const LEVEL_RANK: Record<Level, number> = { priority: 2, watch: 1, snooze: 0, ignore: 0 };

/** Pure. The main keeps its own level unless a name has Priority or Watch:
 * then the highest of those two. */
export function combinedLevel(mainLevel: Level | null, memberLevels: (Level | null)[]): Level | null {
  let best = mainLevel;
  for (const level of memberLevels) {
    if (level === null || LEVEL_RANK[level] === 0) continue;
    if (best === null || LEVEL_RANK[level] > LEVEL_RANK[best]) best = level;
  }
  return best;
}

function toLevel(value: unknown): Level | null {
  if (isLevel(value)) return value;
  return null;
}

async function loadNameRows(sql: Sql, ids: number[]): Promise<Map<number, SqlRow>> {
  const rows = await sql`
    SELECT e.id, e.canonical_name, e.attention, e.merged_into, e.snooze_at, e.returned_at,
           EXISTS (SELECT 1 FROM entities m WHERE m.merged_into = e.id) AS is_main
    FROM entities e WHERE e.id = ANY(${ids}::bigint[])
  `;
  return new Map(rows.map((row) => [Number(row.id), row]));
}

function combineConflict(mainId: number, memberIds: number[], rows: Map<number, SqlRow>): NameResult {
  for (const id of [mainId, ...memberIds]) {
    const row = rows.get(id);
    if (!row) return { ok: false, status: 404, error: `No entity with id ${id}.` };
    if (row.merged_into !== null) return { ok: false, status: 409, error: `Separate ${String(row.canonical_name)} first.` };
  }
  for (const id of memberIds) {
    const row = rows.get(id)!;
    if (row.is_main === true) return { ok: false, status: 409, error: `Separate the names of ${String(row.canonical_name)} first.` };
  }
  return { ok: true };
}

/** Combines members into the main (spec 3.2). Each member link is recorded
 * in merged_links, with added true when the main lacks the article (a link
 * that a still-merged member put on the main counts as lacking), and moved
 * to the main. One statement does the moves and sets merged_into, so a
 * failure leaves nothing half done. The main's level is set first: a retry
 * computes the same level. */
export async function combineEntities(sql: Sql, mainId: number, memberIds: number[], now: Date): Promise<CombineResult> {
  const rows = await loadNameRows(sql, [mainId, ...memberIds]);
  const conflict = combineConflict(mainId, memberIds, rows);
  if (!conflict.ok) return conflict;

  const main = rows.get(mainId)!;
  const mainLevel = toLevel(main.attention);
  const level = combinedLevel(mainLevel, memberIds.map((id) => toLevel(rows.get(id)!.attention)));
  if (level !== mainLevel) await setLevel(sql, mainId, level, now);
  const cols = levelColumns(null, mainId);
  await sql`
    WITH rec AS (
      INSERT INTO merged_links (entity_id, article_id, added)
      SELECT ae.entity_id, ae.article_id, NOT EXISTS (
        SELECT 1 FROM article_entities m
        WHERE m.entity_id = ${mainId} AND m.article_id = ae.article_id AND NOT EXISTS (
          SELECT 1 FROM merged_links o JOIN entities oe ON oe.id = o.entity_id
          WHERE o.article_id = ae.article_id AND o.added AND oe.merged_into = ${mainId}))
      FROM article_entities ae WHERE ae.entity_id = ANY(${memberIds}::bigint[])
      ON CONFLICT (entity_id, article_id) DO UPDATE SET added = EXCLUDED.added
      RETURNING entity_id, article_id, added
    ), moved AS (
      INSERT INTO article_entities (article_id, entity_id)
      SELECT DISTINCT article_id, ${mainId}::bigint FROM rec WHERE added
      ON CONFLICT DO NOTHING
    ), removed AS (
      DELETE FROM article_entities ae USING rec
      WHERE ae.entity_id = rec.entity_id AND ae.article_id = rec.article_id
    )
    UPDATE entities SET merged_into = ${mainId}, status = ${cols.status}, followed = ${cols.followed}
    WHERE id = ANY(${memberIds}::bigint[])
  `;
  return { ok: true, previousLevel: mainLevel, level, previousDates: datesOf(main) };
}

// Restores the member's own links and takes back from the main each link
// that only this member added. The member keeps its own level. One
// statement, so a failure leaves nothing half done.
async function splitMember(sql: Sql, id: number, fromId: number, attention: Level | null): Promise<void> {
  const cols = levelColumns(attention, null);
  await sql`
    WITH rec AS (
      DELETE FROM merged_links WHERE entity_id = ${id} RETURNING article_id, added
    ), restored AS (
      INSERT INTO article_entities (article_id, entity_id)
      SELECT article_id, ${id}::bigint FROM rec
      ON CONFLICT DO NOTHING
    ), taken AS (
      DELETE FROM article_entities
      WHERE entity_id = ${fromId} AND article_id IN (
        SELECT rec.article_id FROM rec
        WHERE rec.added AND NOT EXISTS (
          SELECT 1 FROM merged_links other JOIN entities o ON o.id = other.entity_id
          WHERE other.article_id = rec.article_id AND other.entity_id <> ${id} AND o.merged_into = ${fromId}))
    )
    UPDATE entities SET merged_into = NULL, status = ${cols.status}, followed = ${cols.followed} WHERE id = ${id}
  `;
}

// A stored No: each canonical name goes into the other's not_aliases and
// out of its aliases.
async function storeNo(sql: Sql, id: number, fromId: number): Promise<void> {
  await sql`
    UPDATE entities e SET
      not_aliases = CASE
        WHEN EXISTS (SELECT 1 FROM unnest(e.not_aliases) AS n WHERE lower(n) = lower(o.canonical_name)) THEN e.not_aliases
        ELSE array_append(e.not_aliases, o.canonical_name) END,
      aliases = ARRAY(SELECT a FROM unnest(e.aliases) AS a WHERE lower(a) <> lower(o.canonical_name))
    FROM entities o
    WHERE (e.id = ${id} AND o.id = ${fromId}) OR (e.id = ${fromId} AND o.id = ${id})
  `;
}

async function removeNo(sql: Sql, id: number, fromId: number): Promise<void> {
  await sql`
    UPDATE entities e SET
      not_aliases = ARRAY(SELECT n FROM unnest(e.not_aliases) AS n WHERE lower(n) <> lower(o.canonical_name))
    FROM entities o
    WHERE (e.id = ${id} AND o.id = ${fromId}) OR (e.id = ${fromId} AND o.id = ${id})
  `;
}

/** Separate, No and their Undo (spec 3.3). When id is merged into fromId,
 * Separate splits it off and stores a No, and Undo of a Combine only splits
 * it off. Otherwise this is a No, and Undo of a No removes it. */
export async function separateEntities(sql: Sql, id: number, fromId: number, undo: boolean): Promise<NameResult> {
  const rows = await loadNameRows(sql, [id, fromId]);
  for (const key of [id, fromId]) {
    if (!rows.has(key)) return { ok: false, status: 404, error: `No entity with id ${key}.` };
  }
  const member = rows.get(id)!;
  const merged = member.merged_into !== null && Number(member.merged_into) === fromId;
  if (merged) await splitMember(sql, id, fromId, toLevel(member.attention));
  if (merged && undo) return { ok: true };
  if (undo) await removeNo(sql, id, fromId);
  else await storeNo(sql, id, fromId);
  return { ok: true };
}

// ---- To review (spec 3.5) ----

const ROMAN_NUMERAL = /^M{0,3}(CM|CD|D?C{0,3})(XC|XL|L?X{0,3})(IX|IV|V?I{0,3})$/;
const EDGE_ARTICLES = new Set(["the", "a", "an"]);
const QUESTION_WORDS = new Set(["why", "what", "how", "who", "when", "where", "which"]);
const PUNCTUATION_AT_EDGE = /^[-–—:,]|[-–—:,]$/u;
const BROKEN_END = /(&|\(|['’]s|s['’])$/iu;
const REVIEW_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;
const REVIEW_OUTLETS = 3;

/** Pure. A piece of a name that the extractor cut wrong ("China -",
 * "Why Trump", "VI", "China's"). Punctuation rules read the raw name,
 * word rules read fold(name). */
export function isFragment(name: string): boolean {
  const trimmed = name.trim();
  if (trimmed !== "" && ROMAN_NUMERAL.test(trimmed)) return true;
  if (PUNCTUATION_AT_EDGE.test(trimmed) || BROKEN_END.test(trimmed)) return true;
  const words = fold(trimmed).split(" ").filter((w) => w !== "");
  if (words.length === 0) return true;
  if (words.length === 1 && words[0].length <= 2) return true;
  if (EDGE_ARTICLES.has(words[0]) || EDGE_ARTICLES.has(words[words.length - 1])) return true;
  return QUESTION_WORDS.has(words[0]);
}

export interface ReviewInput {
  kind: "candidate" | "entity";
  name: string;
  fame: string;
  firstSeenAt: Date;
  outlets: number;
  /** Set on an entity that came back from a snooze. */
  returnedAt: Date | null;
}

/** Pure. Rules 1, 2, 4 and 5 of spec 3.5: the ones the candidate fame check
 * applies before it spends a lookup. entityNames holds fold() of every
 * entity's canonical name. */
export function passesReviewBasics(row: ReviewInput, entityNames: Set<string>, now: Date): boolean {
  if (isFragment(row.name)) return false;
  if (row.kind === "candidate" && entityNames.has(fold(row.name))) return false;
  if (row.firstSeenAt.getTime() < now.getTime() - REVIEW_DAYS * DAY_MS) return false;
  return row.outlets >= REVIEW_OUTLETS;
}

/** Pure. A candidate, or an unmerged entity with no level, is in To review
 * when it passes every rule of spec 3.5. A returned entity skips them. */
export function isReviewable(row: ReviewInput, entityNames: Set<string>, now: Date): boolean {
  if (row.kind === "entity" && row.returnedAt !== null) return true;
  if (row.fame !== "not_famous") return false;
  return passesReviewBasics(row, entityNames, now);
}

// ---- Same-as suggestion (spec 3.6) ----

/** fold(text) of spec 1.3: accents and case folded, punctuation as spaces. */
export function fold(text: string): string {
  return foldText(text).replace(/[\p{P}\p{S}]/gu, " ").replace(/\s+/g, " ").trim();
}

export interface SameAsRow {
  id: number | null;
  nameNorm: string | null;
  name: string;
  articleIds: number[];
  notAliases: string[];
}

export interface SameAsMatch {
  id: number | null;
  nameNorm: string | null;
  name: string;
  shared: number;
  total: number;
}

function containsWords(inner: string, outer: string): boolean {
  const outerWords = new Set(outer.split(" "));
  return inner.split(" ").every((word) => outerWords.has(word));
}

function refusesName(row: SameAsRow, other: SameAsRow): boolean {
  const name = fold(other.name);
  return row.notAliases.some((n) => fold(n) === name);
}

function sharedCount(a: SameAsRow, b: SameAsRow): number {
  const bIds = new Set(b.articleIds);
  return a.articleIds.filter((id) => bIds.has(id)).length;
}

function sameAsFor(a: SameAsRow, rows: SameAsRow[]): SameAsMatch | null {
  const foldedA = fold(a.name);
  let best: SameAsMatch | null = null;
  for (const b of rows) {
    const foldedB = fold(b.name);
    if (foldedA === foldedB || !containsWords(foldedA, foldedB)) continue;
    if (refusesName(a, b) || refusesName(b, a)) continue;
    const shared = sharedCount(a, b);
    if (a.articleIds.length === 0 || shared * 2 < a.articleIds.length) continue;
    if (best !== null && shared < best.shared) continue;
    if (best !== null && shared === best.shared && b.name.length <= best.name.length) continue;
    best = { id: b.id, nameNorm: b.nameNorm, name: b.name, shared, total: a.articleIds.length };
  }
  return best;
}

/** Pure. For each row, the longer name it is probably part of: every word
 * of fold(a) is in fold(b), half or more of a's articles are b's, and no
 * stored No. Most shared articles wins, then the longer name. A suggestion
 * only: nothing combines on it. */
export function sameAs(rows: SameAsRow[]): (SameAsMatch | null)[] {
  return rows.map((a) => sameAsFor(a, rows));
}
