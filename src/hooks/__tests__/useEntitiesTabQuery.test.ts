import { describe, it, expect } from "vitest";
import { buildListQuery } from "../useEntitiesTab";
import { parseMergeGroups } from "../useMergeSuggestions";

describe("buildListQuery", () => {
  it("always sends sort and omits status for All", () => {
    const q = new URLSearchParams(buildListQuery("", "all", "all", "all", false, "growth", 0, 50));
    expect(q.get("sort")).toBe("growth");
    expect(q.has("status")).toBe(false);
    expect(q.get("limit")).toBe("50");
  });

  it("sends status and the other sorts", () => {
    const q = new URLSearchParams(buildListQuery(" ru ", "dismissed", "all", "all", false, "diversity", 50, 100));
    expect(q.get("status")).toBe("dismissed");
    expect(q.get("sort")).toBe("diversity");
    expect(q.get("q")).toBe("ru");
    expect(q.get("offset")).toBe("50");
  });
});

const group = {
  canonical: { id: "1", name: "Russia", type: "country", mentions14d: 9 },
  members: [
    { id: "1", name: "Russia", type: "country", mentions14d: 9, status: "tracked" },
    { id: "2", name: "Russland", type: "country", mentions14d: 2, status: "tracked" },
  ],
  reason: "alias",
  wikiTitle: null,
  storedAlias: { name: "Russland", of: "Russia" },
};

describe("parseMergeGroups", () => {
  it("accepts a valid body, including no groups", () => {
    expect(parseMergeGroups({ groups: [group] })).toHaveLength(1);
    expect(parseMergeGroups({ groups: [] })).toEqual([]);
  });

  it("throws on a wikiTitle that is not a string or null", () => {
    expect(() => parseMergeGroups({ groups: [{ ...group, wikiTitle: 5 }] })).toThrow();
  });

  it("accepts a null storedAlias and throws on a wrong one", () => {
    expect(parseMergeGroups({ groups: [{ ...group, storedAlias: null }] })).toHaveLength(1);
    expect(() => parseMergeGroups({ groups: [{ ...group, storedAlias: { name: "Russland" } }] })).toThrow();
    expect(() => parseMergeGroups({ groups: [{ ...group, storedAlias: undefined }] })).toThrow();
  });

  it("throws on a wrong shape", () => {
    expect(() => parseMergeGroups({})).toThrow();
    expect(() => parseMergeGroups(null)).toThrow();
    expect(() => parseMergeGroups({ groups: [{ ...group, reason: "other" }] })).toThrow();
  });

  it("throws on a group with under 2 names, a bad name, or no main id", () => {
    const [main, other] = group.members;
    for (const members of [[], [main], [main, { ...other, id: "x2" }], [main, { ...other, id: 2 }], [main, { ...other, mentions14d: "2" }], [main, { ...other, name: null }]]) {
      expect(() => parseMergeGroups({ groups: [{ ...group, members }] })).toThrow();
    }
    expect(() => parseMergeGroups({ groups: [{ ...group, canonical: { ...group.canonical, id: undefined } }] })).toThrow();
  });
});
