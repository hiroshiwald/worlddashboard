import { describe, it, expect } from "vitest";
import type { MergeGroupData } from "@/components/entities/types";
import {
  countsOf, defaultChoice, freshItem, groupApartText, groupCombineText, groupKey, ignoredItem, listItems, matchItem, rowItem,
  listedItem, storedAliasText,
} from "../name-items";
import type { NameLists, NameRow, SearchMatch } from "../types";

function row(name: string, extra: Partial<NameRow> = {}): NameRow {
  return {
    id: 1, nameNorm: null, name, attention: null, wikiTitle: null, mentions7: 0, mentions30: 0, outlets30: 0,
    lastMentionAt: null, headline: null, firstByOutlet: [], alsoCalled: [], snoozeAt: null, sinceSnooze: null, sameAs: null,
    ...extra,
  };
}

function group(names: string[]): MergeGroupData {
  const members = names.map((name, i) => ({ id: String(i + 10), name, type: "company", mentions14d: 5 - i, status: "tracked" }));
  return { canonical: members[0], members, reason: "wiki", wikiTitle: null, storedAlias: null };
}

const LISTS: NameLists = {
  review: [row("Beta", { id: 2, mentions7: 1, mentions30: 4 }), row("Alpha", { id: null, nameNorm: "alpha", mentions7: 3, mentions30: 3 })],
  mylist: [row("Watched", { id: 3, attention: "watch", mentions30: 9 }), row("Top", { id: 4, attention: "priority", mentions30: 1 })],
  snoozed: [],
  ignored: [{ id: 6, name: "zeta", alsoCalled: [] }, { id: 5, name: "Eta", alsoCalled: [] }],
};

describe("items", () => {
  it("keys an entity by id and a candidate by name_norm", () => {
    expect(rowItem(LISTS.review[0]).key).toBe("e2");
    expect(rowItem(LISTS.review[1]).key).toBe("calpha");
    expect(ignoredItem(LISTS.ignored[0])).toMatchObject({ key: "e6", target: { attention: "ignore" }, row: null, mentions30: 0 });
  });

  it("reads a search match with its level", () => {
    const m: SearchMatch = {
      id: null, nameNorm: "x", name: "X", attention: null, alsoCalled: [], place: "well_known", snoozeAt: null,
      wikiTitle: "X", wikiPageviewsMonthly: 5,
    };
    expect(matchItem(m)).toMatchObject({ key: "cx", wikiTitle: "X", match: m, row: null });
  });

  it("sorts a list by the sort key, Priority first in My list, and Ignored A to Z", () => {
    expect(listItems(LISTS, "review", { key: "m7", desc: true }).map((i) => i.target.name)).toEqual(["Alpha", "Beta"]);
    expect(listItems(LISTS, "review", { key: "m30", desc: true }).map((i) => i.target.name)).toEqual(["Beta", "Alpha"]);
    expect(listItems(LISTS, "mylist", { key: "m30", desc: true }).map((i) => i.target.name)).toEqual(["Top", "Watched"]);
    expect(listItems(LISTS, "ignored", { key: "m7", desc: true }).map((i) => i.target.name)).toEqual(["Eta", "zeta"]);
  });

  it("counts each list and the open duplicate groups", () => {
    expect(countsOf(LISTS, 3)).toEqual({ review: 2, mylist: 2, snoozed: 0, ignored: 2, duplicates: 3 });
    expect(countsOf(null, 0)).toEqual({ review: 0, mylist: 0, snoozed: 0, ignored: 0, duplicates: 0 });
  });
});

describe("duplicate groups", () => {
  it("keeps every name under the first by default", () => {
    const g = group(["Federal Reserve", "Fed", "US Fed"]);
    expect(groupKey(g)).toBe("g10");
    expect(defaultChoice(g)).toEqual({ mainId: "10", kept: ["10", "11", "12"], apart: [] });
  });

  it("writes the combine and the apart toasts", () => {
    const g = group(["Federal Reserve", "Fed", "US Fed"]);
    expect(groupCombineText([g], defaultChoice(g))).toBe("Combined 3 names as Federal Reserve.");
    expect(groupCombineText([g], { mainId: "11", kept: ["10", "11"], apart: ["12"] })).toBe("Combined 2 names as Fed. US Fed stays separate.");
    expect(groupCombineText([g, g], defaultChoice(g))).toBe("Combined 2 groups.");
    expect(groupApartText([g])).toBe("Federal Reserve, Fed and US Fed stay separate.");
    expect(groupApartText([g, g])).toBe("2 groups stay separate.");
  });

  it("says which name is stored as another name", () => {
    const g = group(["South Korea", "Korea"]);
    expect(storedAliasText(g)).toBe("");
    expect(storedAliasText({ ...g, storedAlias: { name: "Korea", of: "South Korea" } }))
      .toBe("Korea is stored as another name of South Korea. ");
  });
});

describe("freshItem", () => {
  it("reads the name again from the lists, else keeps it", () => {
    const old = rowItem({ ...LISTS.mylist[0], alsoCalled: [{ id: 8, name: "Old" }] });
    expect(freshItem(old, LISTS, null).alsoCalled).toEqual([]);
    const gone = rowItem(row("Gone", { id: 99 }));
    expect(freshItem(gone, LISTS, null)).toBe(gone);
  });

  it("gives a search match its list row, with the row's 30-day count", () => {
    const m: SearchMatch = {
      id: 3, nameNorm: null, name: "Watched", attention: "watch", alsoCalled: [], place: "mylist",
      snoozeAt: null, wikiTitle: null, wikiPageviewsMonthly: null,
    };
    expect(listedItem(matchItem(m), LISTS)).toMatchObject({ key: "e3", mentions30: 9 });
    const elsewhere = matchItem({ ...m, id: 77 });
    expect(listedItem(elsewhere, LISTS)).toBe(elsewhere);
  });
});
