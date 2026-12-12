import { describe, it, expect } from "vitest";
import { applyFeedRepairs, approvedUrl, rankCandidates, type FeedCandidate, type FeedRepair } from "../feed-repair";
import type { SourceMeta } from "../../types";

function source(name: string, over: Partial<SourceMeta> = {}): SourceMeta {
  return { name, category: "News", tier: "1", type: "RSS", url: `https://${name}.example/rss`, ...over };
}

function repair(over: Partial<FeedRepair>): FeedRepair {
  return { url: null, replaces: null, approvedAt: null, hold: null, searchedAt: null, searchNote: null, ...over };
}

describe("applyFeedRepairs", () => {
  it("replaces an approved address and its mirror, drops a feed that is off, keeps the rest", () => {
    const sources = [
      source("a", { altUrl: "https://mirror.example/a", site: "https://a.example" }),
      source("b"),
      source("c"),
      source("d"),
    ];
    const repairs = new Map([
      ["a", repair({ url: "https://a.example/new", replaces: "https://a.example/rss" })],
      ["b", repair({ hold: "off", url: "https://b.example/new", replaces: "https://b.example/rss" })],
      ["c", repair({ hold: "kept" })],
    ]);
    expect(applyFeedRepairs(sources, repairs)).toEqual([
      { name: "a", category: "News", tier: "1", type: "RSS", url: "https://a.example/new", site: "https://a.example" },
      sources[2],
      sources[3],
    ]);
  });
});

describe("approvedUrl", () => {
  it("applies an approval only while sources-data.json still holds the address it replaced", () => {
    const approved = repair({ url: "https://a.example/new", replaces: "https://a.example/rss" });
    expect(approvedUrl(approved, "https://a.example/rss")).toBe("https://a.example/new");
    expect(approvedUrl(approved, "https://a.example/fixed-in-the-file")).toBeNull();
    expect(approvedUrl(repair({ hold: "kept" }), "https://a.example/rss")).toBeNull();
    expect(approvedUrl(undefined, "https://a.example/rss")).toBeNull();
  });
  it("lets a file change win over the approval in ingest", () => {
    const repairs = new Map([["a", repair({ url: "https://a.example/new", replaces: "https://a.example/old" })]]);
    expect(applyFeedRepairs([source("a")], repairs)).toEqual([source("a")]);
  });
});

describe("rankCandidates", () => {
  const c = (url: string, over: Partial<FeedCandidate>): FeedCandidate =>
    ({ url, method: "link", itemsIn7d: 5, newestItemAt: "2026-12-12T00:00:00.000Z", titles: [], ...over });

  it("puts the publisher's feeds before a Google News search, then more articles, then newer, then the address", () => {
    const ranked = rankCandidates([
      c("https://g", { method: "google", itemsIn7d: 15 }),
      c("https://few", { itemsIn7d: 2 }),
      c("https://old", { newestItemAt: "2026-12-10T00:00:00.000Z" }),
      c("https://b", { method: "path" }),
      c("https://a", {}),
    ]);
    expect(ranked.map((x) => x.url)).toEqual(["https://a", "https://b", "https://old", "https://few", "https://g"]);
  });
});
