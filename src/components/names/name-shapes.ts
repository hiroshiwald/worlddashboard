import { isLevel } from "./types";

// Shape checks for GET /api/names at the module boundary: each field the
// screen reads (docs/entities-spec.md 4.1, 4.2; types in name-lists.ts).

type Rec = Record<string, unknown>;

function isRec(value: unknown): value is Rec {
  return typeof value === "object" && value !== null;
}

function isText(value: unknown): value is string {
  return typeof value === "string";
}

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isId(value: unknown): value is number {
  return Number.isInteger(value);
}

function isNullOr(value: unknown, check: (v: unknown) => boolean): boolean {
  if (value === null) return true;
  return check(value);
}

function isListOf(value: unknown, check: (v: unknown) => boolean): boolean {
  return Array.isArray(value) && value.every(check);
}

function isAlsoCalled(value: unknown): boolean {
  return isRec(value) && isId(value.id) && isText(value.name);
}

/** An entity id, else a candidate's name_norm. */
function isKeyed(r: Rec): boolean {
  if (r.id === null) return isText(r.nameNorm);
  return isId(r.id) && isNullOr(r.nameNorm, isText);
}

function isTarget(r: Rec): boolean {
  return isKeyed(r) && isText(r.name) && isNullOr(r.attention, isLevel) && isListOf(r.alsoCalled, isAlsoCalled);
}

function isHeadline(value: unknown): boolean {
  return isRec(value) && isText(value.text) && isText(value.link) && isText(value.outlet) && isText(value.at);
}

function isOutletFirst(value: unknown): boolean {
  return isHeadline(value) && isCount((value as Rec).count);
}

function isSinceSnooze(value: unknown): boolean {
  return isRec(value) && isCount(value.mentions) && isCount(value.newOutlets);
}

function isSameAs(value: unknown): boolean {
  return isRec(value) && isKeyed(value) && isText(value.name) && isCount(value.shared) && isCount(value.total);
}

function hasMentions(r: Rec): boolean {
  return isCount(r.mentions7) && isCount(r.mentions30) && isCount(r.outlets30) && isNullOr(r.lastMentionAt, isText)
    && isNullOr(r.headline, isHeadline) && isListOf(r.firstByOutlet, isOutletFirst);
}

export function isNameRow(value: unknown): boolean {
  if (!isRec(value) || !isTarget(value) || !hasMentions(value)) return false;
  return isNullOr(value.wikiTitle, isText) && isNullOr(value.snoozeAt, isText)
    && isNullOr(value.sinceSnooze, isSinceSnooze) && isNullOr(value.sameAs, isSameAs);
}

export function isIgnoredRow(value: unknown): boolean {
  return isRec(value) && isId(value.id) && isText(value.name) && isListOf(value.alsoCalled, isAlsoCalled);
}

const PLACES: ReadonlySet<unknown> = new Set(["review", "mylist", "snoozed", "ignored", "unlisted", "well_known"]);

export function isMatch(value: unknown): boolean {
  if (!isRec(value) || !isTarget(value) || !PLACES.has(value.place)) return false;
  return isNullOr(value.snoozeAt, isText) && isNullOr(value.wikiTitle, isText) && isNullOr(value.wikiPageviewsMonthly, isCount);
}
