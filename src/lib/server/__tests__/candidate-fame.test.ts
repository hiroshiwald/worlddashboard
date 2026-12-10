import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Sql, SqlRow } from "../db";

vi.mock("../wikidata", () => ({
  resolveNamesBatch: vi.fn(),
  lookupWikidataFame: vi.fn(),
  lookupFameFromMatch: vi.fn(),
}));

const { resolveNamesBatch, lookupWikidataFame, lookupFameFromMatch } = await import("../wikidata");
const { runCandidateFameSweep } = await import("../fame-sweep");

const NOW = new Date("2026-12-10T12:00:00Z");
// The sweep compares its deadline with the real clock, so no fixed time works here.
const LATER = Number.MAX_SAFE_INTEGER;

function candidate(name: string, extra: SqlRow = {}): SqlRow {
  return { name_norm: name.toLowerCase(), display_name: name, wiki_title: null, first_seen_at: "2026-12-05T00:00:00Z", outlets: 3, ...extra };
}

function mockSql(candidates: SqlRow[], entityNames: string[]) {
  const calls: { query: string; values: unknown[] }[] = [];
  const sql = (async (strings: TemplateStringsArray, ...values: unknown[]) => {
    const query = strings.join("?");
    calls.push({ query, values });
    if (query.includes("FROM entity_candidates")) return candidates;
    if (query.includes("SELECT canonical_name FROM entities")) return entityNames.map((n) => ({ canonical_name: n }));
    return [];
  }) as Sql;
  return { sql, calls };
}

const updates = (calls: { query: string; values: unknown[] }[]) => calls.filter((c) => c.query.includes("UPDATE entity_candidates"));

describe("runCandidateFameSweep", () => {
  beforeEach(() => {
    vi.mocked(resolveNamesBatch).mockReset().mockResolvedValue({ ok: true, matches: new Map() });
    vi.mocked(lookupWikidataFame).mockReset();
    vi.mocked(lookupFameFromMatch).mockReset();
  });

  it("selects unknown candidates due a check, with 3 or more outlets, first seen in 30 days", async () => {
    const { sql, calls } = mockSql([], []);
    const stats = await runCandidateFameSweep(sql, NOW, LATER);
    expect(stats).toEqual({ checked: 0, succeeded: 0, failed: 0, failureReasons: {} });
    expect(calls[0].query).toContain("fame = 'unknown'");
    expect(calls[0].query).toContain("cardinality(source_names) >=");
    expect(calls[0].values).toEqual(["2026-12-10T06:00:00.000Z", "2026-11-10T12:00:00.000Z", 3]);
    expect(calls).toHaveLength(1);
  });

  it("skips fragments and names equal to an entity's name, and looks up wiki_title first", async () => {
    const rows = [candidate("China -"), candidate("CHINA"), candidate("Kestrel Basin", { wiki_title: "Kestrel Basin (company)" })];
    const { sql } = mockSql(rows, ["China"]);
    vi.mocked(lookupWikidataFame).mockResolvedValue({ ok: false, reason: "search_timeout" });
    await runCandidateFameSweep(sql, NOW, LATER);
    expect(resolveNamesBatch).toHaveBeenCalledWith(["Kestrel Basin (company)"]);
    expect(lookupWikidataFame).toHaveBeenCalledTimes(1);
    expect(lookupWikidataFame).toHaveBeenCalledWith("Kestrel Basin (company)", NOW);
  });

  it("stores the verdict, title and page views, and keeps a title when none matched", async () => {
    const { sql, calls } = mockSql([candidate("Kestrel Basin")], []);
    vi.mocked(lookupWikidataFame).mockResolvedValue({
      ok: true,
      lookup: { matched: false, wikiTitle: null, sitelinks: 0, aliases: [], medianMonthlyPageviews: 0 },
    });
    const stats = await runCandidateFameSweep(sql, NOW, LATER);
    expect(stats.succeeded).toBe(1);
    const [write] = updates(calls);
    expect(write.query).toContain("COALESCE(");
    expect(write.values).toEqual(["not_famous", null, 0, NOW.toISOString(), "kestrel basin"]);
  });

  it("uses the batch match when the batch resolved the name", async () => {
    const match = { id: "Q1", wikiTitle: "Kestrel Basin", sitelinks: 2, aliases: [] };
    vi.mocked(resolveNamesBatch).mockResolvedValue({ ok: true, matches: new Map([["Kestrel Basin", match]]) as never });
    vi.mocked(lookupFameFromMatch).mockResolvedValue({
      ok: true,
      lookup: { matched: true, wikiTitle: "Kestrel Basin", sitelinks: 90, aliases: [], medianMonthlyPageviews: 900000 },
    });
    const { sql, calls } = mockSql([candidate("Kestrel Basin")], []);
    await runCandidateFameSweep(sql, NOW, LATER);
    expect(lookupWikidataFame).not.toHaveBeenCalled();
    expect(updates(calls)[0].values.slice(0, 3)).toEqual(["famous", "Kestrel Basin", 900000]);
  });

  it("stamps only fame_checked_at on a failure or a throw", async () => {
    const { sql, calls } = mockSql([candidate("Kestrel Basin"), candidate("Jonas Kestrel")], []);
    vi.mocked(lookupWikidataFame).mockResolvedValueOnce({ ok: false, reason: "search_timeout" }).mockRejectedValueOnce(new TypeError("bad"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    const stats = await runCandidateFameSweep(sql, NOW, LATER);
    expect(stats).toMatchObject({ checked: 2, failed: 2, failureReasons: { search_timeout: 1, exception_TypeError: 1 } });
    for (const write of updates(calls)) {
      expect(write.query).toContain("SET fame_checked_at =");
      expect(write.query).not.toContain("fame =");
    }
  });

  it("aborts before any lookup when the batch call is rate limited", async () => {
    vi.mocked(resolveNamesBatch).mockResolvedValue({ ok: false, reason: "batch_http_429" });
    const { sql, calls } = mockSql([candidate("Kestrel Basin")], []);
    const stats = await runCandidateFameSweep(sql, NOW, LATER);
    expect(stats.abortedReason).toBe("rate_limited");
    expect(updates(calls)).toEqual([]);
  });

  it("checks nothing after the deadline", async () => {
    vi.mocked(resolveNamesBatch).mockClear();
    const { sql, calls } = mockSql([candidate("Kestrel Basin")], []);
    const stats = await runCandidateFameSweep(sql, NOW, 0);
    expect(stats.checked).toBe(0);
    expect(calls).toEqual([]);
    expect(resolveNamesBatch).not.toHaveBeenCalled();
  });
});
