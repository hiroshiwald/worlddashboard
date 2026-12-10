import type { MergeGroupData } from "@/components/entities/types";
import type { DialogState } from "./CombineDialog";
import type { SortKey } from "./name-format";
import { groupKey, listItems, matchItem, type Item, type Sort } from "./name-items";
import type { ListKey, NameLists, NamesView, SearchMatch } from "./types";

// What the Entities screen shows, as a pure reducer (docs/entities-mockup.html
// `ui`: view, search, sort, cursor, selection, panel and dialog).

export interface ScreenState {
  view: NamesView;
  search: string;
  sort: Sort;
  /** Selected names, kept as shown, so a Combine can use names the search no longer shows. */
  selected: ReadonlyMap<string, Item>;
  /** Selected duplicate groups, by groupKey. */
  groups: ReadonlySet<string>;
  cursor: string | null;
  /** The row keys at the last `keep`, so the row that takes the cursor's place gets it. */
  rows: readonly string[];
  /** The row of the last Undo: the next rows give it the cursor if it shows (mockup undo()). */
  undone: string | null;
  panel: Item | null;
  dialog: DialogState | null;
}

export type ScreenAction =
  | { type: "view"; view: NamesView }
  | { type: "search"; text: string }
  | { type: "sort"; key: SortKey }
  | { type: "select"; item: Item; on: boolean }
  | { type: "selectAll"; items: Item[]; on: boolean }
  | { type: "selectGroup"; key: string; on: boolean }
  | { type: "selectAllGroups"; keys: string[]; on: boolean }
  | { type: "clear" }
  | { type: "cursor"; key: string | null }
  | { type: "move"; keys: string[]; step: number }
  | { type: "keep"; keys: string[] }
  | { type: "undone"; key: string }
  | { type: "panel"; item: Item | null }
  | { type: "dialog"; dialog: DialogState | null };

export const INITIAL: ScreenState = {
  view: "review", search: "", sort: { key: "m7", desc: true }, selected: new Map(), groups: new Set(),
  cursor: null, rows: [], undone: null, panel: null, dialog: null,
};

function selectItems(state: ScreenState, items: Item[], on: boolean): ScreenState {
  const selected = new Map(state.selected);
  for (const item of items) {
    if (on) selected.set(item.key, item);
    else selected.delete(item.key);
  }
  return { ...state, selected };
}

function selectGroups(state: ScreenState, keys: string[], on: boolean): ScreenState {
  const groups = new Set(state.groups);
  for (const key of keys) {
    if (on) groups.add(key);
    else groups.delete(key);
  }
  return { ...state, groups };
}

function search(state: ScreenState, text: string): ScreenState {
  let groups = state.groups;
  if (state.view === "duplicates") groups = new Set();
  return { ...state, search: text, cursor: null, undone: null, groups };
}

/** The active column reverses; another column starts largest first. */
function sortBy(state: ScreenState, key: SortKey): ScreenState {
  let desc = true;
  if (key === state.sort.key) desc = !state.sort.desc;
  return { ...state, sort: { key, desc }, undone: null };
}

function move(state: ScreenState, keys: string[], step: number): ScreenState {
  if (keys.length === 0) return state;
  const at = keys.indexOf(state.cursor ?? "");
  if (at === -1) return { ...state, cursor: keys[0], undone: null };
  return { ...state, cursor: keys[Math.min(keys.length - 1, Math.max(0, at + step))], undone: null };
}

/** After the rows change: the cursor keeps its row, or goes to the row that
 * takes its place (mockup replaceCursor). */
function keep(prev: ScreenState, keys: string[]): ScreenState {
  const state = { ...prev, rows: keys, undone: null };
  if (prev.undone !== null && keys.includes(prev.undone)) return { ...state, cursor: prev.undone };
  if (prev.cursor === null || keys.includes(prev.cursor)) return state;
  if (keys.length === 0) return { ...state, cursor: null };
  const at = Math.max(0, prev.rows.indexOf(prev.cursor));
  return { ...state, cursor: keys[Math.min(at, keys.length - 1)] };
}

function openPanel(state: ScreenState, item: Item | null): ScreenState {
  if (item === null) return { ...state, panel: null };
  return { ...state, panel: item, cursor: item.key, undone: null };
}

/** The row of an Undo gets the cursor now when it shows, else at the next reload. */
function undone(state: ScreenState, key: string): ScreenState {
  if (state.rows.includes(key)) return { ...state, cursor: key, undone: null };
  return { ...state, undone: key };
}

export function screenReducer(state: ScreenState, action: ScreenAction): ScreenState {
  switch (action.type) {
    case "view":
      return { ...state, view: action.view, search: "", cursor: null, undone: null, selected: new Map(), groups: new Set(), panel: null };
    case "search": return search(state, action.text);
    case "sort": return sortBy(state, action.key);
    case "select": return selectItems(state, [action.item], action.on);
    case "selectAll": return selectItems(state, action.items, action.on);
    case "selectGroup": return selectGroups(state, [action.key], action.on);
    case "selectAllGroups": return selectGroups(state, action.keys, action.on);
    case "clear": return { ...state, selected: new Map(), groups: new Set() };
    case "cursor": return { ...state, cursor: action.key, undone: null };
    case "move": return move(state, action.keys, action.step);
    case "keep": return keep(state, action.keys);
    case "undone": return undone(state, action.key);
    case "panel": return openPanel(state, action.item);
    case "dialog": return { ...state, dialog: action.dialog };
  }
}

export interface Visible {
  searching: boolean;
  /** The Duplicates view, with no search. */
  dup: boolean;
  items: Item[];
  groups: MergeGroupData[];
  /** The row keys, in order, for the cursor. */
  keys: string[];
}

const LIST_KEYS: ReadonlySet<string> = new Set(["review", "mylist", "snoozed", "ignored"]);

function isListKey(view: NamesView): view is ListKey {
  return LIST_KEYS.has(view);
}

export function visibleOf(state: ScreenState, lists: NameLists | null, matches: SearchMatch[] | null, groups: MergeGroupData[]): Visible {
  const searching = state.search.trim() !== "";
  if (searching) {
    const items = (matches ?? []).map(matchItem);
    return { searching, dup: false, items, groups: [], keys: items.map((i) => i.key) };
  }
  if (state.view === "duplicates") return { searching, dup: true, items: [], groups, keys: groups.map(groupKey) };
  if (lists === null || !isListKey(state.view)) return { searching, dup: false, items: [], groups: [], keys: [] };
  const items = listItems(lists, state.view, state.sort);
  return { searching, dup: false, items, groups: [], keys: items.map((i) => i.key) };
}

const EMPTY: Record<ListKey | "duplicates", string> = {
  review: "Nothing to review. A name shows here when 3 or more outlets name it within 30 days of its first article and it has under 20,000 Wikipedia views a month.",
  mylist: "No names on your list. Choose Priority or Watch on a name in To review.",
  snoozed: "No snoozed names.",
  ignored: "No ignored names.",
  duplicates: "No duplicates to check. Names show here when they have the same Wikipedia page, or when one name is stored as another name of the other.",
};

export function emptyText(view: ListKey | "duplicates", search: string): string {
  if (search.trim() !== "") return `No name matches “${search}”.`;
  return EMPTY[view];
}
