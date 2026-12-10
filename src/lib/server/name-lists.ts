import type { Sql, SqlRow } from "./db";
import { fold, isFragment, isLevel, isReviewable, sameAs, type Level, type SameAsMatch, type SameAsRow } from "./names";
import { loadMentions, loadSinceSnooze, mentionStats, type LoadedMentions, type Mention, type MentionStats, type SinceSnooze } from "./name-mentions";

// The four lists of the Entities tab and the name search
// (docs/entities-spec.md 1.5, 3.5, 4.1, 4.2).

const DAY_MS = 24 * 60 * 60 * 1000;
const LIST_DAYS = 30;
const MIN_CANDIDATE_OUTLETS = 3;
export const MAX_MATCHES = 50;

export type ListKey = "review" | "mylist" | "snoozed" | "ignored";
export type Place = ListKey | "unlisted" | "well_known";

export interface AlsoCalled {
  id: number;
  name: string;
}

export interface NameRow extends Omit<MentionStats, "articleIds"> {
  id: number | null;
  nameNorm: string | null;
  name: string;
  attention: Level | null;
  wikiTitle: string | null;
  alsoCalled: AlsoCalled[];
  snoozeAt: string | null;
  sinceSnooze: SinceSnooze | null;
  sameAs: SameAsMatch | null;
}

export interface IgnoredRow {
  id: number;
  name: string;
  alsoCalled: AlsoCalled[];
}

export interface NameLists {
  review: NameRow[];
  mylist: NameRow[];
  snoozed: NameRow[];
  ignored: IgnoredRow[];
}

export interface SearchMatch {
  id: number | null;
  nameNorm: string | null;
  name: string;
  attention: Level | null;
  alsoCalled: AlsoCalled[];
  place: Place;
  snoozeAt: string | null;
  wikiTitle: string | null;
  wikiPageviewsMonthly: number | null;
}

/** One entity (kind entity) or candidate (kind candidate) as read. */
export interface NameInput {
  kind: "entity" | "candidate";
  id: number | null;
  nameNorm: string | null;
  name: string;
  person: boolean;
  attention: Level | null;
  fame: string;
  wikiTitle: string | null;
  wikiPageviewsMonthly: number | null;
  firstSeenAt: Date;
  snoozeAt: Date | null;
  returnedAt: Date | null;
  notAliases: string[];
  /** A candidate's outlets: its source_names. Entities count outlets30. */
  sourceOutlets: number;
}

export interface NameInputs {
  names: NameInput[];
  /** Names in no list, for search only. Some are also in `names`. */
  unlisted: NameInput[];
  merged: { id: number; name: string; mainId: number }[];
  /** fold() of every entity's canonical name. */
  entityNames: Set<string>;
  mentions: LoadedMentions;
  /** Spec 3.7 item 4 by entity id, for snoozed and returned entities. */
  sinceSnooze: Map<number, SinceSnooze>;
}

// ---- pure assembly ----

function alsoCalledByMain(merged: NameInputs["merged"]): Map<number, AlsoCalled[]> {
  const byMain = new Map<number, AlsoCalled[]>();
  for (const m of merged) {
    const list = byMain.get(m.mainId) ?? [];
    list.push({ id: m.id, name: m.name });
    byMain.set(m.mainId, list);
  }
  return byMain;
}

function alsoCalledOf(n: NameInput, byMain: Map<number, AlsoCalled[]>): AlsoCalled[] {
  if (n.id === null) return [];
  return byMain.get(n.id) ?? [];
}

function mentionsOf(n: NameInput, mentions: LoadedMentions): Mention[] {
  if (n.kind === "entity") return mentions.byId.get(n.id as number) ?? [];
  return mentions.byNorm.get(n.nameNorm as string) ?? [];
}

function placeOf(n: NameInput, outlets30: number, entityNames: Set<string>, now: Date): ListKey | null {
  if (n.attention === "priority" || n.attention === "watch") return "mylist";
  if (n.attention === "snooze") return "snoozed";
  if (n.attention === "ignore") return "ignored";
  let outlets = n.sourceOutlets;
  if (n.kind === "entity") outlets = outlets30;
  const input = { kind: n.kind, name: n.name, fame: n.fame, firstSeenAt: n.firstSeenAt, outlets, returnedAt: n.returnedAt };
  if (isReviewable(input, entityNames, now)) return "review";
  return null;
}

interface Placed {
  input: NameInput;
  place: ListKey;
  stats: MentionStats;
}

function placeAll(inputs: NameInputs, now: Date): Placed[] {
  const placed: Placed[] = [];
  for (const input of inputs.names) {
    const mentions = mentionsOf(input, inputs.mentions);
    const stats = mentionStats(mentions, { name: input.name, person: input.person }, now);
    const place = placeOf(input, stats.outlets30, inputs.entityNames, now);
    if (place !== null) placed.push({ input, place, stats });
  }
  return placed;
}

// Spec 4.1: sinceSnooze is for a snoozed entity or a returned one.
function needsSinceSnooze(n: NameInput): boolean {
  if (n.kind !== "entity" || n.snoozeAt === null) return false;
  if (n.attention === "snooze") return true;
  return n.attention === null && n.returnedAt !== null;
}

function sinceSnoozeOf(n: NameInput, since: Map<number, SinceSnooze>): SinceSnooze | null {
  if (!needsSinceSnooze(n)) return null;
  return since.get(n.id as number) ?? { mentions: 0, newOutlets: 0 };
}

function toNameRow(p: Placed, alsoCalled: AlsoCalled[], since: Map<number, SinceSnooze>): NameRow {
  const { mentions7, mentions30, outlets30, lastMentionAt, headline, firstByOutlet } = p.stats;
  const n = p.input;
  let snoozeAt: string | null = null;
  if (n.snoozeAt !== null) snoozeAt = n.snoozeAt.toISOString();
  return {
    id: n.id, nameNorm: n.nameNorm, name: n.name, attention: n.attention, wikiTitle: n.wikiTitle,
    mentions7, mentions30, outlets30, lastMentionAt, headline, firstByOutlet,
    alsoCalled, snoozeAt, sinceSnooze: sinceSnoozeOf(n, since), sameAs: null,
  };
}

function toSameAsRow(p: Placed): SameAsRow {
  const n = p.input;
  return { id: n.id, nameNorm: n.nameNorm, name: n.name, articleIds: p.stats.articleIds, notAliases: n.notAliases };
}

/** Pure. The four lists of spec 4.1. Same-as suggestions run over To review
 * and My list only (spec 3.6). */
export function assembleNames(inputs: NameInputs, now: Date): NameLists {
  const byMain = alsoCalledByMain(inputs.merged);
  const lists: NameLists = { review: [], mylist: [], snoozed: [], ignored: [] };
  const suggestable: { row: NameRow; placed: Placed }[] = [];
  for (const placed of placeAll(inputs, now)) {
    const alsoCalled = alsoCalledOf(placed.input, byMain);
    if (placed.place === "ignored") {
      lists.ignored.push({ id: placed.input.id as number, name: placed.input.name, alsoCalled });
      continue;
    }
    const row = toNameRow(placed, alsoCalled, inputs.sinceSnooze);
    lists[placed.place].push(row);
    if (placed.place !== "snoozed") suggestable.push({ row, placed });
  }
  const suggestions = sameAs(suggestable.map((s) => toSameAsRow(s.placed)));
  suggestable.forEach((s, i) => {
    s.row.sameAs = suggestions[i];
  });
  return lists;
}

function toMatch(n: NameInput, place: Place, alsoCalled: AlsoCalled[]): SearchMatch {
  let snoozeAt: string | null = null;
  if (n.snoozeAt !== null) snoozeAt = n.snoozeAt.toISOString();
  return {
    id: n.id, nameNorm: n.nameNorm, name: n.name, attention: n.attention, alsoCalled, place, snoozeAt,
    wikiTitle: n.wikiTitle, wikiPageviewsMonthly: n.wikiPageviewsMonthly,
  };
}

function isMatch(match: SearchMatch, needle: string): boolean {
  const texts = [match.name, ...match.alsoCalled.map((a) => a.name)];
  if (match.wikiTitle !== null) texts.push(match.wikiTitle);
  return texts.some((text) => fold(text).includes(needle));
}

const PLACE_ORDER: Record<Place, number> = { review: 0, mylist: 1, snoozed: 2, ignored: 3, unlisted: 4, well_known: 5 };

// To review, My list, Snoozed, Ignored, no list, well known; A to Z in each.
function compareMatches(a: SearchMatch, b: SearchMatch): number {
  const d = PLACE_ORDER[a.place] - PLACE_ORDER[b.place];
  if (d !== 0) return d;
  return fold(a.name).localeCompare(fold(b.name));
}

function keyOf(n: NameInput): string {
  if (n.kind === "entity") return `e${n.id}`;
  return `c${n.nameNorm}`;
}

function unlistedPlace(n: NameInput): Place {
  if (n.fame === "famous") return "well_known";
  return "unlisted";
}

/** Pure. The first 50 matches in place order: names from the lists, then
 * the names in no list (well known last), where fold(q) is part of fold()
 * of the name, a merged name or the wiki_title. */
export function matchNames(inputs: NameInputs, q: string, now: Date): SearchMatch[] {
  const needle = fold(q);
  const byMain = alsoCalledByMain(inputs.merged);
  const placed = placeAll(inputs, now);
  const all = placed.map((p) => toMatch(p.input, p.place, alsoCalledOf(p.input, byMain)));
  const listed = new Set(placed.map((p) => keyOf(p.input)));
  for (const n of inputs.unlisted) {
    if (!listed.has(keyOf(n))) all.push(toMatch(n, unlistedPlace(n), alsoCalledOf(n, byMain)));
  }
  return all.filter((match) => isMatch(match, needle)).sort(compareMatches).slice(0, MAX_MATCHES);
}

// ---- loading ----

function toDate(value: unknown): Date {
  const date = value instanceof Date ? value : new Date(String(value));
  if (Number.isNaN(date.getTime())) throw new Error(`name-lists: not a date: ${String(value)}`);
  return date;
}

function toDateOrNull(value: unknown): Date | null {
  if (value === null || value === undefined) return null;
  return toDate(value);
}

function toStringOrNull(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  return String(value);
}

function toNumberOrNull(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  return Number(value);
}

function toEntityInput(row: SqlRow): NameInput {
  let attention: Level | null = null;
  if (isLevel(row.attention)) attention = row.attention;
  return {
    kind: "entity", id: Number(row.id), nameNorm: null, name: String(row.canonical_name), person: row.type === "person",
    attention, fame: String(row.fame), wikiTitle: toStringOrNull(row.wiki_title),
    wikiPageviewsMonthly: toNumberOrNull(row.wiki_pageviews_monthly), firstSeenAt: toDate(row.first_seen_at),
    snoozeAt: toDateOrNull(row.snooze_at), returnedAt: toDateOrNull(row.returned_at),
    notAliases: Array.isArray(row.not_aliases) ? row.not_aliases.map(String) : [], sourceOutlets: 0,
  };
}

function toCandidateInput(row: SqlRow): NameInput {
  return {
    kind: "candidate", id: null, nameNorm: String(row.name_norm), name: String(row.display_name),
    person: row.type_hint === "person", attention: null, fame: String(row.fame), wikiTitle: toStringOrNull(row.wiki_title),
    wikiPageviewsMonthly: toNumberOrNull(row.wiki_pageviews_monthly), firstSeenAt: toDate(row.first_seen_at),
    snoozeAt: null, returnedAt: null, notAliases: [], sourceOutlets: Number(row.outlets),
  };
}

// Unmerged entities that can be in a list: with a level, returned from a
// snooze, or not famous and new enough for To review.
async function loadListEntities(sql: Sql, since30: string): Promise<NameInput[]> {
  const rows = await sql`
    SELECT id, canonical_name, type, attention, fame, wiki_title, wiki_pageviews_monthly,
           first_seen_at, snooze_at, returned_at, not_aliases
    FROM entities
    WHERE merged_into IS NULL
      AND (attention IS NOT NULL OR returned_at IS NOT NULL
           OR (fame = 'not_famous' AND first_seen_at >= ${since30}::timestamptz))`;
  return rows.map(toEntityInput);
}

async function loadListCandidates(sql: Sql, since30: string): Promise<NameInput[]> {
  const rows = await sql`
    SELECT name_norm, display_name, type_hint, fame, wiki_title, wiki_pageviews_monthly, first_seen_at,
           cardinality(source_names) AS outlets
    FROM entity_candidates
    WHERE fame = 'not_famous' AND first_seen_at >= ${since30}::timestamptz
      AND cardinality(source_names) >= ${MIN_CANDIDATE_OUTLETS}`;
  return rows.map(toCandidateInput);
}

/** Names that can be in no list: unmerged entities with no level that never
 * came back from a snooze, and candidates that are not an entity. A
 * candidate that is a fragment is left out (spec 3.5 rule 1). An entity
 * stays: it was stored on purpose, even with a short name such as UK. */
async function loadUnlisted(sql: Sql, entityNames: Set<string>): Promise<NameInput[]> {
  const entityRows = await sql`
    SELECT id, canonical_name, type, attention, fame, wiki_title, wiki_pageviews_monthly,
           first_seen_at, snooze_at, returned_at, not_aliases
    FROM entities
    WHERE merged_into IS NULL AND attention IS NULL AND returned_at IS NULL`;
  const candidateRows = await sql`
    SELECT name_norm, display_name, type_hint, fame, wiki_title, wiki_pageviews_monthly, first_seen_at,
           cardinality(source_names) AS outlets
    FROM entity_candidates`;
  const candidates = candidateRows.map(toCandidateInput)
    .filter((c) => !entityNames.has(fold(c.name)) && !isFragment(c.name));
  return [...entityRows.map(toEntityInput), ...candidates];
}

/** Read-only. Every row the lists (and, with withUnlisted, the search)
 * need, in at most eight queries. */
export async function loadNameInputs(sql: Sql, now: Date, withUnlisted: boolean): Promise<NameInputs> {
  const since30 = new Date(now.getTime() - LIST_DAYS * DAY_MS).toISOString();
  const entities = await loadListEntities(sql, since30);
  const allRows = await sql`SELECT id, canonical_name, merged_into FROM entities`;
  const entityNames = new Set(allRows.map((row) => fold(String(row.canonical_name))));
  const merged = allRows
    .filter((row) => row.merged_into !== null && row.merged_into !== undefined)
    .map((row) => ({ id: Number(row.id), name: String(row.canonical_name), mainId: Number(row.merged_into) }));
  const candidates = (await loadListCandidates(sql, since30)).filter((c) =>
    isReviewable({ ...c, kind: "candidate", outlets: c.sourceOutlets }, entityNames, now),
  );
  const counted = entities.filter((e) => e.attention !== "ignore");
  const mentions = await loadMentions(
    sql,
    candidates.map((c) => c.nameNorm as string),
    counted.map((e) => e.id as number),
    new Date(since30),
  );
  const sinceSnooze = await loadSinceSnooze(sql, entities.filter(needsSinceSnooze).map((e) => e.id as number));
  let unlisted: NameInput[] = [];
  if (withUnlisted) unlisted = await loadUnlisted(sql, entityNames);
  return { names: [...entities, ...candidates], unlisted, merged, entityNames, mentions, sinceSnooze };
}

export async function loadNames(sql: Sql, now: Date): Promise<NameLists> {
  return assembleNames(await loadNameInputs(sql, now, false), now);
}

export async function searchNames(sql: Sql, q: string, now: Date): Promise<SearchMatch[]> {
  return matchNames(await loadNameInputs(sql, now, true), q, now);
}
