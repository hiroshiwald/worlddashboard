import { describe, it, expect } from "vitest";
import { mentionStats, sinceStats, toMention, type Mention } from "../name-mentions";

let seq = 0;
function m(outlet: string, at: string, title = "Other news"): Mention {
  seq += 1;
  return { articleId: seq, link: `https://x.example/${seq}`, outlet, at: new Date(at), text: title };
}

const NOW = new Date("2026-12-09T18:00:00Z");
const KESTREL = { name: "Kestrel Basin", person: false };

describe("mentionStats", () => {
  const spec = [
    m("A", "2026-12-01T10:00:00Z"),
    m("A", "2026-12-09T10:00:00Z"),
    m("B", "2026-12-09T11:00:00Z"),
    m("C", "2026-11-05T10:00:00Z"),
  ];

  it("counts the spec example: mentions7 2, mentions30 3, outlets30 2", () => {
    const stats = mentionStats(spec, KESTREL, NOW);
    expect(stats).toMatchObject({ mentions7: 2, mentions30: 3, outlets30: 2 });
    expect(stats.lastMentionAt).toBe("2026-12-09T11:00:00.000Z");
    expect(stats.articleIds).toEqual([spec[0].articleId, spec[1].articleId, spec[2].articleId]);
  });

  it("lists each outlet's first mention and its count, oldest outlet first", () => {
    const stats = mentionStats(spec, KESTREL, NOW);
    expect(stats.firstByOutlet.map((o) => [o.outlet, o.at, o.count])).toEqual([
      ["A", "2026-12-01T10:00:00.000Z", 2],
      ["B", "2026-12-09T11:00:00.000Z", 1],
    ]);
  });

  it("gives zeros and no headline for no mentions", () => {
    expect(mentionStats([], KESTREL, NOW)).toEqual({
      mentions7: 0, mentions30: 0, outlets30: 0, lastMentionAt: null, articleIds: [], headline: null, firstByOutlet: [],
    });
  });

  describe("headline", () => {
    it("takes the earliest naming mention on the 7-day day with the most outlets", () => {
      const rows = [
        m("A", "2026-12-07T09:00:00Z", "Kestrel Basin wins a bid"),
        m("B", "2026-12-07T10:00:00Z", "Other news"),
        m("C", "2026-12-07T08:00:00Z", "Kestrel Basin earlier story"),
        m("D", "2026-12-08T10:00:00Z", "Kestrel Basin newest"),
      ];
      expect(mentionStats(rows, KESTREL, NOW).headline).toEqual({
        text: "Kestrel Basin earlier story", link: rows[2].link, outlet: "C", at: "2026-12-07T08:00:00.000Z",
      });
    });

    it("takes the later day on a tie", () => {
      const rows = [m("A", "2026-12-07T09:00:00Z", "Kestrel Basin one"), m("B", "2026-12-08T09:00:00Z", "Kestrel Basin two")];
      expect(mentionStats(rows, KESTREL, NOW).headline?.text).toBe("Kestrel Basin two");
    });

    it("else takes the newest naming mention, else the newest mention", () => {
      const rows = [
        m("A", "2026-12-08T09:00:00Z", "Other news"),
        m("B", "2026-12-08T10:00:00Z", "Other news"),
        m("C", "2026-11-20T09:00:00Z", "Kestrel Basin old story"),
      ];
      expect(mentionStats(rows, KESTREL, NOW).headline?.text).toBe("Kestrel Basin old story");
      expect(mentionStats(rows.slice(0, 2), KESTREL, NOW).headline?.link).toBe(rows[1].link);
    });

    it("matches a person's last name, folded", () => {
      const rows = [m("A", "2026-12-08T09:00:00Z", "Other news"), m("B", "2026-12-01T09:00:00Z", "Why KESTRÉL left")];
      expect(mentionStats(rows, { name: "Jonas Kestrel", person: true }, NOW).headline?.outlet).toBe("B");
      expect(mentionStats(rows, { name: "Jonas Kestrel", person: false }, NOW).headline?.outlet).toBe("A");
    });
  });
});

describe("sinceStats", () => {
  it("gives the spec example since Dec 5: 2 mentions and 1 new outlet", () => {
    const rows = [
      m("A", "2026-12-01T10:00:00Z"),
      m("A", "2026-12-09T10:00:00Z"),
      m("B", "2026-12-09T11:00:00Z"),
      m("C", "2026-11-05T10:00:00Z"),
    ];
    expect(sinceStats(rows, new Date("2026-12-05T00:00:00Z"))).toEqual({ mentions: 2, newOutlets: 1 });
  });
});

describe("toMention", () => {
  it("prefers title_en, else strips the publisher suffix, and falls back to first_seen_at", () => {
    const row = { id: 7, link: "https://x.example/7", source_name: "A", title: "Big news - Reuters", title_en: null,
      published_at: null, first_seen_at: "2026-12-09T00:00:00Z" };
    expect(toMention(row)).toEqual({ articleId: 7, link: "https://x.example/7", outlet: "A", at: new Date("2026-12-09T00:00:00Z"), text: "Big news" });
    expect(toMention({ ...row, title_en: "English" }).text).toBe("English");
  });
});
