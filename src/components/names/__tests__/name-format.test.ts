import { describe, it, expect } from "vitest";
import { byName, compareMatches, compareRows, defaultMain, foldName, joinAnd, levelText, monD, plural, wikiUrl } from "../name-format";
import type { NameRow, SearchMatch } from "../types";

function row(name: string, extra: Partial<NameRow> = {}): NameRow {
  return {
    id: 1, nameNorm: null, name, attention: null, wikiTitle: null, mentions7: 0, mentions30: 0, outlets30: 0,
    lastMentionAt: null, headline: null, firstByOutlet: [], alsoCalled: [], snoozeAt: null, sinceSnooze: null, sameAs: null,
    ...extra,
  };
}

describe("text helpers", () => {
  it("folds, pluralizes, joins and dates", () => {
    expect(foldName("Café-Society’s")).toBe("cafe society s");
    expect([plural(1, "mention"), plural(0, "mention"), plural(2, "new outlet")]).toEqual(["1 mention", "0 mentions", "2 new outlets"]);
    expect([joinAnd(["A"]), joinAnd(["A", "B"]), joinAnd(["A", "B", "C"])]).toEqual(["A", "A and B", "A, B and C"]);
    expect(monD("2026-12-09T23:59:00Z")).toBe("Dec 9");
    expect(byName("éclair", "Eclair")).toBeGreaterThan(0);
    expect(wikiUrl("Alexandria Ocasio-Cortez")).toBe("https://en.wikipedia.org/wiki/Alexandria_Ocasio-Cortez");
  });

  it("writes the level toast for one name and for several", () => {
    const now = new Date("2026-12-10T12:00:00Z");
    expect(levelText(["Reko Diq"], "priority", now)).toBe("Reko Diq: Priority. In My list.");
    expect(levelText(["Reko Diq"], "watch", now)).toBe("Reko Diq: Watch. In My list.");
    expect(levelText(["Reko Diq"], "snooze", now)).toBe("Reko Diq: snoozed until Dec 17, or until 3 new outlets name it.");
    expect(levelText(["A", "B"], "ignore", now)).toBe("2 names: ignored. New articles will not bring them back.");
  });
});

describe("compareRows", () => {
  it("puts Priority first, no mentions last, then the column, the tie key and the name", () => {
    const rows = [
      row("Quiet"),
      row("Busy", { mentions7: 5, mentions30: 9 }),
      row("Top", { attention: "priority", mentions30: 1 }),
      row("Tied late", { mentions7: 2, mentions30: 3, lastMentionAt: "2026-12-09T00:00:00Z" }),
      row("Tied early", { mentions7: 2, mentions30: 3, lastMentionAt: "2026-12-08T00:00:00Z" }),
    ];
    const order = (desc: boolean) => [...rows].sort((a, b) => compareRows(a, b, "m7", desc)).map((r) => r.name);
    expect(order(true)).toEqual(["Top", "Busy", "Tied late", "Tied early", "Quiet"]);
    expect(order(false)).toEqual(["Top", "Tied late", "Tied early", "Busy", "Quiet"]);
  });

  it("breaks a 30-day tie on 7 days, then the name", () => {
    const a = row("B", { mentions30: 3, mentions7: 1 });
    const b = row("A", { mentions30: 3, mentions7: 2 });
    const c = row("C", { mentions30: 3, mentions7: 1 });
    expect([a, b, c].sort((x, y) => compareRows(x, y, "m30", true)).map((r) => r.name)).toEqual(["A", "B", "C"]);
  });
});

describe("compareMatches", () => {
  it("orders by place, then A to Z", () => {
    const m = (name: string, place: SearchMatch["place"]): SearchMatch => ({
      id: 1, nameNorm: null, name, alsoCalled: [], place, snoozeAt: null, wikiTitle: null, wikiPageviewsMonthly: null,
    });
    const sorted = [m("Z", "well_known"), m("B", "ignored"), m("A", "ignored"), m("Y", "review")].sort(compareMatches);
    expect(sorted.map((x) => x.name)).toEqual(["Y", "A", "B", "Z"]);
  });
});

describe("defaultMain", () => {
  it("prefers the own Wikipedia title, then 30-day mentions, then the longer name, then A to Z", () => {
    expect(defaultMain([row("AOC", { mentions30: 21 }), row("Alexandria Ocasio-Cortez", { mentions30: 18, wikiTitle: "Alexandria Ocasio-Cortez" })]).name)
      .toBe("Alexandria Ocasio-Cortez");
    expect(defaultMain([row("Fed", { mentions30: 5 }), row("Federal Reserve", { mentions30: 2 })]).name).toBe("Fed");
    expect(defaultMain([row("Fed"), row("Federal Reserve")]).name).toBe("Federal Reserve");
    expect(defaultMain([row("Bbb"), row("Aaa")]).name).toBe("Aaa");
  });
});
