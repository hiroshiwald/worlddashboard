// Spec 7.1, the fame check release test. The network part runs only when the
// owner gives the file of the 50 removed Dec 9 names (a JSON array of
// strings), because that list is not in the repository:
//   FAME_REMOVED_NAMES=/path/removed.json npx vitest run src/lib/server/__tests__/fame-release.test.ts
// The 13 kept names come from docs/entities-spread-baseline.json.
import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "fs";
import path from "path";
import {
  lookupFameFromMatch, lookupWikidataFame, REQUEST_TIMEOUT_MS, resolveNamesBatch,
  type EntityDetails, type NameBatchResult, type WikidataLookupResult,
} from "../wikidata";
import { computeWikiFameVerdict } from "../fame";

type Verdict = "famous" | "not_famous" | "unknown";

interface Checked {
  name: string;
  verdict: Verdict;
  detail: string;
}

const REMOVED_COUNT = 50;
const KEPT_COUNT = 13;
const REMOVED_FAMOUS_NEEDED = 40;
const KEPT_NOT_FAMOUS_NEEDED = 11;

/** A failed lookup is never a verdict (fame.ts): it is "unknown". */
function verdictOf(result: WikidataLookupResult): Verdict {
  if (!result.ok) return "unknown";
  return computeWikiFameVerdict(result.lookup);
}

function detailOf(result: WikidataLookupResult): string {
  if (!result.ok) return `lookup failed: ${result.reason}`;
  const { wikiTitle, sitelinks, medianMonthlyPageviews } = result.lookup;
  return `${wikiTitle ?? "no English page"}, ${sitelinks} sitelinks, ${medianMonthlyPageviews} monthly views`;
}

function count(checked: Checked[], verdict: Verdict): number {
  return checked.filter((c) => c.verdict === verdict).length;
}

/** Spec 7.1: 40 of the 50 removed names famous, and 11 of the 13 kept names
 * not famous. A lookup that still fails after its retries makes the run
 * inconclusive: a network fault is not a fame-check result. */
function passes(removed: Checked[], kept: Checked[]): { removedFamous: number; keptNotFamous: number; pass: boolean } {
  const removedFamous = count(removed, "famous");
  const keptNotFamous = count(kept, "not_famous");
  return { removedFamous, keptNotFamous, pass: removedFamous >= REMOVED_FAMOUS_NEEDED && keptNotFamous >= KEPT_NOT_FAMOUS_NEEDED };
}

function failedLookups(checked: Checked[]): string[] {
  return checked.filter((c) => c.verdict === "unknown").map((c) => `${c.name} (${c.detail})`);
}

function isName(value: unknown): boolean {
  if (typeof value !== "string") return false;
  return value.trim() !== "";
}

function readNames(file: string, expected: number, pick: (body: unknown) => unknown): string[] {
  const names = pick(JSON.parse(readFileSync(file, "utf8")));
  if (!Array.isArray(names) || !names.every(isName)) throw new Error(`${file}: expected an array of names`);
  if (names.length !== expected) throw new Error(`${file}: expected ${expected} names, found ${names.length}`);
  return names;
}

const TRIES = 3;
const RETRY_PAUSE_MS = 5_000;
// lookupWikidataFame sends at most 3 requests in a row, each cut at REQUEST_TIMEOUT_MS.
const REQUESTS_PER_LOOKUP = 3;
const WORST_NAME_MS = TRIES * REQUESTS_PER_LOOKUP * REQUEST_TIMEOUT_MS + (TRIES - 1) * RETRY_PAUSE_MS;
// Every name at its worst, one batch call per list, and one minute to spare: about 50 minutes.
const WORST_RUN_MS = (REMOVED_COUNT + KEPT_COUNT) * WORST_NAME_MS + 2 * REQUEST_TIMEOUT_MS + 60_000;

/** The network calls and the pause between tries; the unit tests give their own. */
interface Lookups {
  batch: (names: string[]) => Promise<NameBatchResult>;
  search: (name: string, now: Date) => Promise<WikidataLookupResult>;
  fromMatch: (match: EntityDetails, now: Date) => Promise<WikidataLookupResult>;
  pause: () => Promise<void>;
}

const WIKIDATA: Lookups = {
  batch: resolveNamesBatch,
  search: lookupWikidataFame,
  fromMatch: lookupFameFromMatch,
  pause: () => new Promise((resolve) => setTimeout(resolve, RETRY_PAUSE_MS)),
};

/** Tries a lookup up to TRIES times, as the app retries a failed check later. */
async function withRetries(lookup: () => Promise<WikidataLookupResult>, pause: () => Promise<void>): Promise<WikidataLookupResult> {
  let result = await lookup();
  for (let tryNumber = 2; tryNumber <= TRIES && !result.ok; tryNumber += 1) {
    await pause();
    result = await lookup();
  }
  return result;
}

// The app's order (fame-sweep.ts runCandidateFameSweep): one batch call for
// names that are exact English Wikipedia titles, then the search for the
// rest. One name at a time, so Wikidata sees no burst of requests. `report`
// gets each verdict when it is known, so a run that times out still shows them.
async function checkAll(names: string[], now: Date, lookups: Lookups, report: (c: Checked) => void): Promise<Checked[]> {
  const batch = await lookups.batch(names);
  const checked: Checked[] = [];
  for (const name of names) {
    const match = batch.ok ? batch.matches.get(name) : undefined;
    const lookup = () => (match === undefined ? lookups.search(name, now) : lookups.fromMatch(match, now));
    const result = await withRetries(lookup, lookups.pause);
    const c: Checked = { name, verdict: verdictOf(result), detail: detailOf(result) };
    report(c);
    checked.push(c);
  }
  return checked;
}

function logChecked(c: Checked): void {
  console.log(`${c.verdict.padEnd(10)} ${c.name}: ${c.detail}`);
}

function row(name: string, verdict: Verdict): Checked {
  return { name, verdict, detail: "" };
}

describe("spec 7.1 tally", () => {
  it("reads a failed lookup as unknown and a match by its views", () => {
    expect(verdictOf({ ok: false, reason: "search_timeout" })).toBe("unknown");
    const lookup = { matched: true, wikiTitle: "X", sitelinks: 3, aliases: [], medianMonthlyPageviews: 25_000 };
    expect(verdictOf({ ok: true, lookup })).toBe("famous");
    expect(verdictOf({ ok: true, lookup: { ...lookup, medianMonthlyPageviews: 100 } })).toBe("not_famous");
  });

  it("passes at 40 famous removed names and 11 not famous kept names", () => {
    const removed = [...Array(40).fill(row("a", "famous")), ...Array(10).fill(row("b", "not_famous"))];
    const kept = [...Array(11).fill(row("c", "not_famous")), ...Array(2).fill(row("d", "famous"))];
    expect(passes(removed, kept)).toEqual({ removedFamous: 40, keptNotFamous: 11, pass: true });
    expect(passes(removed.slice(1), kept).pass).toBe(false);
    expect(passes(removed, kept.slice(1)).pass).toBe(false);
  });

  it("lists the lookups that failed", () => {
    expect(failedLookups([row("a", "famous"), { name: "b", verdict: "unknown", detail: "lookup failed: search_timeout" }]))
      .toEqual(["b (lookup failed: search_timeout)"]);
  });

  it("accepts only non-empty names", () => {
    expect([isName("Hegseth"), isName(" "), isName(5)]).toEqual([true, false, false]);
  });
});

const LOOKUP = { matched: true, wikiTitle: "X", sitelinks: 3, aliases: [], medianMonthlyPageviews: 25_000 };
const FOUND: WikidataLookupResult = { ok: true, lookup: LOOKUP };
const FAILED: WikidataLookupResult = { ok: false, reason: "search_timeout" };

function fakeLookups(batch: NameBatchResult): Lookups {
  return { batch: vi.fn(async () => batch), search: vi.fn(async () => FOUND), fromMatch: vi.fn(async () => FOUND), pause: vi.fn(async () => {}) };
}

describe("spec 7.1 lookups", () => {
  it("tries once when the lookup works", async () => {
    const lookup = vi.fn(async () => FOUND);
    const pause = vi.fn(async () => {});
    expect(await withRetries(lookup, pause)).toBe(FOUND);
    expect([lookup.mock.calls.length, pause.mock.calls.length]).toEqual([1, 0]);
  });

  it("tries again after a pause until the lookup works", async () => {
    const lookup = vi.fn<() => Promise<WikidataLookupResult>>().mockResolvedValueOnce(FAILED).mockResolvedValueOnce(FOUND);
    const pause = vi.fn(async () => {});
    expect(await withRetries(lookup, pause)).toBe(FOUND);
    expect([lookup.mock.calls.length, pause.mock.calls.length]).toEqual([2, 1]);
  });

  it("gives the failure after the last try", async () => {
    const lookup = vi.fn(async () => FAILED);
    const pause = vi.fn(async () => {});
    expect(await withRetries(lookup, pause)).toBe(FAILED);
    expect([lookup.mock.calls.length, pause.mock.calls.length]).toEqual([TRIES, TRIES - 1]);
  });

  it("uses the batch match for an exact title and the search for the other names", async () => {
    const match: EntityDetails = { wikiTitle: "Hegseth", sitelinks: 3, aliases: [] };
    const lookups = fakeLookups({ ok: true, matches: new Map([["Hegseth", match]]) });
    const reported: string[] = [];
    const checked = await checkAll(["Hegseth", "Reko Diq"], new Date(0), lookups, (c) => reported.push(c.name));
    expect(lookups.fromMatch).toHaveBeenCalledWith(match, new Date(0));
    expect(lookups.search).toHaveBeenCalledWith("Reko Diq", new Date(0));
    expect([lookups.fromMatch, lookups.search].map((f) => vi.mocked(f).mock.calls.length)).toEqual([1, 1]);
    expect(checked.map((c) => c.verdict)).toEqual(["famous", "famous"]);
    expect(reported).toEqual(["Hegseth", "Reko Diq"]);
  });

  it("uses the search for every name when the batch call fails", async () => {
    const lookups = fakeLookups({ ok: false, reason: "batch_entities_timeout" });
    await checkAll(["Hegseth", "Reko Diq"], new Date(0), lookups, () => {});
    expect(lookups.fromMatch).not.toHaveBeenCalled();
    expect(lookups.search).toHaveBeenCalledTimes(2);
  });
});

const REMOVED_FILE = process.env.FAME_REMOVED_NAMES;

describe.skipIf(REMOVED_FILE === undefined)("spec 7.1 fame check on Wikidata (network)", () => {
  it("calls 40 of the 50 removed names famous and 11 of the 13 kept names not famous", async () => {
    const baselineFile = path.resolve(__dirname, "../../../../docs/entities-spread-baseline.json");
    const baseline = JSON.parse(readFileSync(baselineFile, "utf8")) as { capturedAt: string };
    const kept = readNames(baselineFile, KEPT_COUNT, (b) => (b as { names: { name: unknown }[] }).names.map((n) => n.name));
    const removed = readNames(REMOVED_FILE as string, REMOVED_COUNT, (b) => b);
    // The pageview window ends 2 months before `now`, so Dec 9 gives the window of the baseline.
    const now = new Date(baseline.capturedAt);
    const removedChecked = await checkAll(removed, now, WIKIDATA, logChecked);
    const keptChecked = await checkAll(kept, now, WIKIDATA, logChecked);
    const failed = failedLookups([...removedChecked, ...keptChecked]);
    if (failed.length > 0) throw new Error(`Inconclusive: ${failed.length} lookups failed after ${TRIES} tries: ${failed.join("; ")}`);
    const result = passes(removedChecked, keptChecked);
    console.log(`Removed names famous: ${result.removedFamous} of ${REMOVED_COUNT} (need ${REMOVED_FAMOUS_NEEDED}).`);
    console.log(`Kept names not famous: ${result.keptNotFamous} of ${KEPT_COUNT} (need ${KEPT_NOT_FAMOUS_NEEDED}).`);
    expect(result.pass).toBe(true);
  }, WORST_RUN_MS);
});
