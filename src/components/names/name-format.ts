import { foldText } from "@/lib/candidate-match";
import { normalizeName } from "@/lib/soft-merge";
import type { Level, NameRow, Place, SearchMatch } from "./types";

// Pure text and order rules of the Entities screen (docs/entities-mockup.html).

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const SNOOZE_DAYS = 7;
export const RETURN_OUTLETS = 3;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Accents and case folded, every run of other characters one space. */
export function foldName(text: string): string {
  return foldText(text).replace(/[^a-z0-9]+/g, " ").trim();
}

export function plural(count: number, word: string): string {
  if (count === 1) return `1 ${word}`;
  return `${count} ${word}s`;
}

/** "A", "A and B", "A, B and C". */
export function joinAnd(words: string[]): string {
  if (words.length === 1) return words[0];
  return `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
}

/** "Dec 9", in UTC. */
export function monD(iso: string): string {
  const date = new Date(iso);
  return `${MON[date.getUTCMonth()]} ${date.getUTCDate()}`;
}

/** A to Z after folding; the name as written breaks a tie. */
export function byName(a: string, b: string): number {
  const d = foldName(a).localeCompare(foldName(b));
  if (d !== 0) return d;
  return a.localeCompare(b);
}

export function snoozeUntil(snoozeAt: string): string {
  return new Date(new Date(snoozeAt).getTime() + SNOOZE_DAYS * DAY_MS).toISOString();
}

/** The toast after a level change on one or more names. */
export function levelText(names: string[], level: Level, now: Date): string {
  let who = `${names.length} names`;
  let it = "them";
  if (names.length === 1) {
    who = names[0];
    it = "it";
  }
  if (level === "priority") return `${who}: Priority. In My list.`;
  if (level === "watch") return `${who}: Watch. In My list.`;
  if (level === "snooze") return `${who}: snoozed until ${monD(snoozeUntil(now.toISOString()))}, or until ${RETURN_OUTLETS} new outlets name ${it}.`;
  return `${who}: ignored. New articles will not bring ${it} back.`;
}

export type SortKey = "m7" | "m30" | "outlets";

const SORT_FIELD: Record<SortKey, "mentions7" | "mentions30" | "outlets30"> = {
  m7: "mentions7",
  m30: "mentions30",
  outlets: "outlets30",
};

function lastMs(row: NameRow): number {
  if (row.lastMentionAt === null) return 0;
  return new Date(row.lastMentionAt).getTime();
}

// The second key does not reverse: the last mention for 7 days, else 7 days.
function tieBreak(a: NameRow, b: NameRow, key: SortKey): number {
  if (key === "m7") return lastMs(b) - lastMs(a);
  return b.mentions7 - a.mentions7;
}

/** My list puts Priority first, names with no mentions go last, then the
 * sort column, then the tie key, then the name. */
export function compareRows(a: NameRow, b: NameRow, key: SortKey, desc: boolean): number {
  const group = Number(a.attention !== "priority") - Number(b.attention !== "priority");
  if (group !== 0) return group;
  const none = Number(a.mentions30 === 0) - Number(b.mentions30 === 0);
  if (none !== 0) return none;
  const d = b[SORT_FIELD[key]] - a[SORT_FIELD[key]];
  if (d !== 0 && desc) return d;
  if (d !== 0) return -d;
  const tie = tieBreak(a, b, key);
  if (tie !== 0) return tie;
  return a.name.localeCompare(b.name);
}

const PLACE_ORDER: Record<Place, number> = { review: 0, mylist: 1, snoozed: 2, ignored: 3, well_known: 4 };

/** Search: To review, My list, Snoozed, Ignored, well known; A to Z in each. */
export function compareMatches(a: SearchMatch, b: SearchMatch): number {
  const d = PLACE_ORDER[a.place] - PLACE_ORDER[b.place];
  if (d !== 0) return d;
  return byName(a.name, b.name);
}

function ownTitle(row: NameRow): number {
  return Number(row.wikiTitle !== null && normalizeName(row.name) === normalizeName(row.wikiTitle));
}

/** Main-name order (spec 1.6) with 30-day mentions: the name equal to its
 * own Wikipedia title, then more mentions, then the longer name, then A to Z. */
export function defaultMain(rows: NameRow[]): NameRow {
  return [...rows].sort((a, b) => {
    const own = ownTitle(b) - ownTitle(a);
    if (own !== 0) return own;
    if (a.mentions30 !== b.mentions30) return b.mentions30 - a.mentions30;
    if (a.name.length !== b.name.length) return b.name.length - a.name.length;
    return byName(a.name, b.name);
  })[0];
}

export function wikiUrl(title: string): string {
  return `https://en.wikipedia.org/wiki/${encodeURI(title.replaceAll(" ", "_"))}`;
}
