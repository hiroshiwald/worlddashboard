// Spec 7.1, the fame check release test. The network part runs only when the
// owner gives the file of the 50 removed Dec 9 names (a JSON array of
// strings), because that list is not in the repository:
//   FAME_REMOVED_NAMES=/path/removed.json npx vitest run src/lib/server/__tests__/fame-release.test.ts
// The 13 kept names come from docs/entities-spread-baseline.json.
import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import path from "path";
import { lookupFameFromMatch, lookupWikidataFame, resolveNamesBatch, type WikidataLookupResult } from "../wikidata";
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

/** Tries a lookup up to TRIES times, as the app retries a failed check later. */
async function withRetries(lookup: () => Promise<WikidataLookupResult>): Promise<WikidataLookupResult> {
  let result = await lookup();
  for (let tryNumber = 2; tryNumber <= TRIES && !result.ok; tryNumber += 1) {
    await new Promise((resolve) => setTimeout(resolve, RETRY_PAUSE_MS));
    result = await lookup();
  }
  return result;
}

// The app's order (fame-sweep.ts runCandidateFameSweep): one batch call for
// names that are exact English Wikipedia titles, then the search for the
// rest. One name at a time, so Wikidata sees no burst of requests.
async function checkAll(names: string[], now: Date): Promise<Checked[]> {
  const batch = await resolveNamesBatch(names);
  const checked: Checked[] = [];
  for (const name of names) {
    const match = batch.ok ? batch.matches.get(name) : undefined;
    const lookup = () => (match === undefined ? lookupWikidataFame(name, now) : lookupFameFromMatch(match, now));
    const result = await withRetries(lookup);
    checked.push({ name, verdict: verdictOf(result), detail: detailOf(result) });
  }
  return checked;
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

const REMOVED_FILE = process.env.FAME_REMOVED_NAMES;

describe.skipIf(REMOVED_FILE === undefined)("spec 7.1 fame check on Wikidata (network)", () => {
  it("calls 40 of the 50 removed names famous and 11 of the 13 kept names not famous", async () => {
    const baselineFile = path.resolve(__dirname, "../../../../docs/entities-spread-baseline.json");
    const baseline = JSON.parse(readFileSync(baselineFile, "utf8")) as { capturedAt: string };
    const kept = readNames(baselineFile, KEPT_COUNT, (b) => (b as { names: { name: unknown }[] }).names.map((n) => n.name));
    const removed = readNames(REMOVED_FILE as string, REMOVED_COUNT, (b) => b);
    // The pageview window ends 2 months before `now`, so Dec 9 gives the window of the baseline.
    const now = new Date(baseline.capturedAt);
    const removedChecked = await checkAll(removed, now);
    const keptChecked = await checkAll(kept, now);
    for (const c of [...removedChecked, ...keptChecked]) console.log(`${c.verdict.padEnd(10)} ${c.name}: ${c.detail}`);
    const failed = failedLookups([...removedChecked, ...keptChecked]);
    if (failed.length > 0) throw new Error(`Inconclusive: ${failed.length} lookups failed after ${TRIES} tries: ${failed.join("; ")}`);
    const result = passes(removedChecked, keptChecked);
    console.log(`Removed names famous: ${result.removedFamous} of ${REMOVED_COUNT} (need ${REMOVED_FAMOUS_NEEDED}).`);
    console.log(`Kept names not famous: ${result.keptNotFamous} of ${KEPT_COUNT} (need ${KEPT_NOT_FAMOUS_NEEDED}).`);
    expect(result.pass).toBe(true);
  }, 15 * 60_000);
});
