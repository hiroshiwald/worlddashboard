import { describe, it, expect } from "vitest";
import { parseMatches, parseNameLists } from "../useNames";

describe("parseNameLists", () => {
  it("accepts the four lists", () => {
    const body = { review: [{ name: "A", alsoCalled: [] }], mylist: [], snoozed: [], ignored: [] };
    expect(parseNameLists(body)).toBe(body);
  });

  it.each([null, {}, { review: [], mylist: [], snoozed: [] }, { review: [{ name: 1, alsoCalled: [] }], mylist: [], snoozed: [], ignored: [] }])(
    "throws on %j",
    (body) => {
      expect(() => parseNameLists(body)).toThrow("Unexpected names response");
    },
  );
});

describe("parseMatches", () => {
  it("accepts matches and throws on a wrong shape", () => {
    expect(parseMatches({ matches: [{ name: "A", alsoCalled: [] }] })).toHaveLength(1);
    expect(() => parseMatches({ matches: [{ alsoCalled: [] }] })).toThrow("Unexpected search response");
    expect(() => parseMatches({})).toThrow("Unexpected search response");
  });
});
