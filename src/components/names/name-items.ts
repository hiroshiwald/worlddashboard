import type { MergeGroupData } from "@/components/entities/types";
import { byName, compareRows, joinAnd, plural, type SortKey } from "./name-format";
import { nameKey, type AlsoCalled, type IgnoredRow, type ListKey, type NameLists, type NameRow, type NameTarget, type SearchMatch } from "./types";

// The rows the Entities screen shows, built from GET /api/names, its search
// and GET /api/entities/merges (docs/entities-mockup.html visible()).

export interface Item {
  key: string;
  target: NameTarget;
  alsoCalled: AlsoCalled[];
  wikiTitle: string | null;
  mentions30: number;
  /** The full row of To review, My list and Snoozed. */
  row: NameRow | null;
  /** The row of a search. */
  match: SearchMatch | null;
}

export interface Sort {
  key: SortKey;
  desc: boolean;
}

export function rowItem(row: NameRow): Item {
  const target = { id: row.id, nameNorm: row.nameNorm, name: row.name, attention: row.attention };
  return { key: nameKey(target), target, alsoCalled: row.alsoCalled, wikiTitle: row.wikiTitle, mentions30: row.mentions30, row, match: null };
}

export function ignoredItem(row: IgnoredRow): Item {
  const target: NameTarget = { id: row.id, nameNorm: null, name: row.name, attention: "ignore" };
  return { key: nameKey(target), target, alsoCalled: row.alsoCalled, wikiTitle: null, mentions30: 0, row: null, match: null };
}

export function matchItem(match: SearchMatch): Item {
  const target = { id: match.id, nameNorm: match.nameNorm, name: match.name, attention: match.attention };
  return { key: nameKey(target), target, alsoCalled: match.alsoCalled, wikiTitle: match.wikiTitle, mentions30: 0, row: null, match };
}

/** The rows of a list: Ignored A to Z, the others in the sort order. */
export function listItems(lists: NameLists, view: ListKey, sort: Sort): Item[] {
  if (view === "ignored") return lists.ignored.map(ignoredItem).sort((a, b) => byName(a.target.name, b.target.name));
  return [...lists[view]].sort((a, b) => compareRows(a, b, sort.key, sort.desc)).map(rowItem);
}

function listedItems(lists: NameLists | null): Item[] {
  if (lists === null) return [];
  return [...lists.review, ...lists.mylist, ...lists.snoozed].map(rowItem).concat(lists.ignored.map(ignoredItem));
}

/** The same name as last loaded: from the search for a match, else from the
 * lists. The item as it was when the name is in neither. */
export function freshItem(item: Item, lists: NameLists | null, matches: SearchMatch[] | null): Item {
  let pool = listedItems(lists);
  if (item.match !== null) pool = (matches ?? []).map(matchItem);
  return pool.find((i) => i.key === item.key) ?? item;
}

/** The name's list row when it has one (a search match carries no counts), else the item. */
export function listedItem(item: Item, lists: NameLists | null): Item {
  return listedItems(lists).find((i) => i.key === item.key) ?? item;
}

export type Counts = Record<ListKey | "duplicates", number>;

export function countsOf(lists: NameLists | null, groups: number): Counts {
  if (lists === null) return { review: 0, mylist: 0, snoozed: 0, ignored: 0, duplicates: groups };
  return {
    review: lists.review.length, mylist: lists.mylist.length, snoozed: lists.snoozed.length,
    ignored: lists.ignored.length, duplicates: groups,
  };
}

// ---- Duplicates (spec 5.10). Member ids are strings, as the API sends them.

export interface Choice {
  mainId: string;
  kept: string[];
  apart: string[];
}

export function groupKey(group: MergeGroupData): string {
  return `g${group.canonical.id}`;
}

/** Every name kept, under the name shown first. */
export function defaultChoice(group: MergeGroupData): Choice {
  return { mainId: group.members[0].id, kept: group.members.map((m) => m.id), apart: [] };
}

function memberName(group: MergeGroupData, id: string): string {
  const member = group.members.find((m) => m.id === id);
  if (member === undefined) throw new Error(`No member ${id} in the group`);
  return member.name;
}

export function groupCombineText(groups: MergeGroupData[], choice: Choice): string {
  if (groups.length > 1) return `Combined ${groups.length} groups.`;
  const text = `Combined ${choice.kept.length} names as ${memberName(groups[0], choice.mainId)}.`;
  if (choice.apart.length === 0) return text;
  const apart = groups[0].members.filter((m) => choice.apart.includes(m.id)).map((m) => m.name);
  let verb = "stay";
  if (apart.length === 1) verb = "stays";
  return `${text} ${joinAnd(apart)} ${verb} separate.`;
}

export function groupApartText(groups: MergeGroupData[]): string {
  if (groups.length > 1) return `${groups.length} groups stay separate.`;
  return `${joinAnd(groups[0].members.map((m) => m.name))} stay separate.`;
}

/** "Korea is stored as another name of South Korea. ", or "" when no name is. */
export function storedAliasText(group: MergeGroupData): string {
  if (group.storedAlias === null) return "";
  return `${group.storedAlias.name} is stored as another name of ${group.storedAlias.of}. `;
}

/** "Federal Reserve and 2 other names", for the row's labels. */
export function groupWho(group: MergeGroupData): string {
  return `${group.members[0].name} and ${plural(group.members.length - 1, "other name")}`;
}
