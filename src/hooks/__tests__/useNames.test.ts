import { describe, it, expect } from "vitest";
import { parseMatches, parseNameLists } from "../useNames";

const HEADLINE = { text: "T", link: "https://a.test/1", outlet: "A", at: "2026-12-01T00:00:00Z" };

function row(extra: Record<string, unknown> = {}) {
  return {
    id: 1, nameNorm: null, name: "A", attention: null, wikiTitle: null, alsoCalled: [{ id: 2, name: "B" }],
    mentions7: 1, mentions30: 3, outlets30: 3, lastMentionAt: null, headline: HEADLINE,
    firstByOutlet: [{ ...HEADLINE, count: 2 }], snoozeAt: null, sinceSnooze: null,
    sameAs: { id: null, nameNorm: "b", name: "B", shared: 2, total: 3 }, ...extra,
  };
}

function match(extra: Record<string, unknown> = {}) {
  return {
    id: null, nameNorm: "a", name: "A", attention: null, alsoCalled: [], place: "review",
    snoozeAt: null, wikiTitle: null, wikiPageviewsMonthly: null, ...extra,
  };
}

const lists = (review: unknown[], ignored: unknown[] = []) => ({ review, mylist: [], snoozed: [], ignored });

describe("parseNameLists", () => {
  it("accepts the four lists", () => {
    const body = lists([row(), row({ id: null, nameNorm: "c", attention: "watch", sinceSnooze: { mentions: 1, newOutlets: 0 }, sameAs: null })], [{ id: 3, name: "C", alsoCalled: [] }]);
    expect(parseNameLists(body)).toBe(body);
  });

  it.each([
    ["no body", null],
    ["no lists", {}],
    ["a missing list", { review: [], mylist: [], snoozed: [] }],
    ["a name that is not text", lists([row({ name: 1 })])],
    ["no headline field", lists([row({ headline: undefined })])],
    ["a bad headline", lists([row({ headline: { text: "T" } })])],
    ["neither id nor nameNorm", lists([row({ id: null })])],
    ["an unknown level", lists([row({ attention: "later" })])],
    ["a count that is not a number", lists([row({ mentions30: "3" })])],
    ["a bad outlet entry", lists([row({ firstByOutlet: [HEADLINE] })])],
    ["a bad also-called name", lists([row({ alsoCalled: [{ id: "2", name: "B" }] })])],
    ["a bad Same-as", lists([row({ sameAs: { name: "B" } })])],
    ["an ignored row with no id", lists([], [{ name: "C", alsoCalled: [] }])],
  ])("throws on %s", (_, body) => {
    expect(() => parseNameLists(body)).toThrow("Unexpected names response");
  });
});

describe("parseMatches", () => {
  it("accepts matches and throws on a wrong shape", () => {
    expect(parseMatches({ matches: [match(), match({ id: 4, nameNorm: null, place: "well_known", wikiPageviewsMonthly: 90000 })] })).toHaveLength(2);
    for (const bad of [{ alsoCalled: [] }, match({ place: "elsewhere" }), match({ nameNorm: null }), match({ wikiPageviewsMonthly: "9" })]) {
      expect(() => parseMatches({ matches: [bad] })).toThrow("Unexpected search response");
    }
    expect(() => parseMatches({})).toThrow("Unexpected search response");
  });
});
