import { describe, it, expect, vi, afterEach } from "vitest";
import { allItemsBefore, fetchAllFeeds, type CacheEntry } from "../feed-fetcher";
import type { SourceMeta } from "../types";

const source: SourceMeta = { name: "A", category: "News", tier: "1", url: "https://a.example/rss", type: "RSS" };

function rss(items: string): Response {
  return new Response(`<rss><channel>${items}</channel></rss>`, { status: 200 });
}

function item(title: string, published = new Date()): string {
  return `<item><title>${title}</title><link>https://a.example/${encodeURIComponent(title)}</link><pubDate>${published.toUTCString()}</pubDate></item>`;
}

afterEach(() => {
  delete process.env.RELAY_URL;
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("allItemsBefore", () => {
  const cutoff = Date.parse("2026-12-04T00:00:00Z");
  it("is true when each item and entry date is before the cutoff, and ignores the channel date", () => {
    const xml = `<rss><channel><pubDate>Fri, 11 Dec 2026 10:00:00 GMT</pubDate>
      <item><pubDate>Tue, 01 Dec 2026 10:00:00 GMT</pubDate></item>
      <item><dc:date>2026-12-03T10:00:00Z</dc:date></item></channel></rss>`;
    expect(allItemsBefore(xml, cutoff)).toBe(true);
    expect(allItemsBefore("<feed><entry><updated>2026-11-30T00:00:00Z</updated></entry></feed>", cutoff)).toBe(true);
  });
  it("is false when an item is not before the cutoff", () => {
    expect(allItemsBefore("<item><pubDate>Tue, 01 Dec 2026 10:00:00 GMT</pubDate></item><item><pubDate>Fri, 04 Dec 2026 00:00:00 GMT</pubDate></item>", cutoff)).toBe(false);
  });
  it("is false when an item has no parseable date", () => {
    expect(allItemsBefore("<item><pubDate>Tue, 01 Dec 2026 10:00:00 GMT</pubDate></item><item><pubDate>no date</pubDate></item>", cutoff)).toBe(false);
    expect(allItemsBefore("<item><pubDate>Tue, 01 Dec 2026 10:00:00 GMT</pubDate></item><item><title>Undated</title></item>", cutoff)).toBe(false);
  });
  it("is false when there are no items", () => {
    expect(allItemsBefore("<html>Moved</html>", cutoff)).toBe(false);
  });
});

describe("fetchAllFeeds diagnostics", () => {
  it("keeps the failure when it serves a stale cached copy", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-11T10:00:00Z"));
    const fetchMock = vi.fn().mockResolvedValueOnce(rss(item("Ceasefire talks resume in Doha")));
    vi.stubGlobal("fetch", fetchMock);
    const cache = new Map<string, CacheEntry>();
    await fetchAllFeeds([source], cache);

    vi.setSystemTime(new Date("2026-12-11T10:10:00Z"));
    fetchMock.mockResolvedValueOnce(new Response("gone", { status: 404 }));
    const second = await fetchAllFeeds([source], cache);
    expect(second.items).toHaveLength(1);
    expect(second.feedDiagnostics[0]).toMatchObject({ phase: "failed", error: "HTTP 404", fromCache: true });
  });

  it("names an answer that holds no feed items", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("<html>Moved</html>", { status: 200 })));
    const result = await fetchAllFeeds([source], new Map());
    expect(result.feedDiagnostics[0]).toMatchObject({ phase: "failed", error: "The answer holds no usable feed items" });
  });

  it("does not call a feed quiet when its item dates do not parse", async () => {
    const german = '<item><title>Gipfel beginnt</title><link>https://a.example/g</link><pubDate>Fr, 11 Dez 2026 10:00:00 +0100</pubDate></item>';
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(rss(german)));
    const result = await fetchAllFeeds([source], new Map());
    expect(result.feedDiagnostics[0]).toMatchObject({ phase: "failed", error: "The answer holds no usable feed items" });
    expect(result.feedDiagnostics[0].errorType).toBeUndefined();
  });

  it("does not call a feed quiet when its recent dates do not parse but an old date does", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-11T12:00:00Z"));
    const dated = (title: string, date: string) => `<item><title>${title}</title><link>https://a.example/${title}</link><pubDate>${date}</pubDate></item>`;
    const feed = dated("neu", "Fr, 11 Dez 2026 10:00:00 +0100") + dated("alt", "Sa, 28 Nov 2026 10:00:00 +0100");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(rss(feed)));
    const result = await fetchAllFeeds([source], new Map());
    expect(result.feedDiagnostics[0].errorType).toBeUndefined();
  });

  it("does not call a feed quiet when an undated item sits next to an old one", async () => {
    const undated = '<item><title>Breaking news</title><link>https://a.example/b</link></item>';
    const old = item("Summit communique published", new Date(Date.now() - 10 * 24 * 60 * 60 * 1000));
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(rss(undated + old)));
    const result = await fetchAllFeeds([source], new Map());
    expect(result.feedDiagnostics[0].errorType).toBeUndefined();
  });

  it("does not call a feed quiet when its recent items were all dropped", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(rss(item(""))));
    const result = await fetchAllFeeds([source], new Map());
    expect(result.feedDiagnostics[0].errorType).toBeUndefined();
  });

  it("marks a quiet feed that only the relay could reach as quiet", async () => {
    process.env.RELAY_URL = "https://relay.example";
    const old = rss(item("Summit communique published", new Date(Date.now() - 10 * 24 * 60 * 60 * 1000)));
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(new Response("blocked", { status: 403 })).mockResolvedValueOnce(old));
    const result = await fetchAllFeeds([source], new Map());
    expect(result.feedDiagnostics[0]).toMatchObject({ phase: "failed", errorType: "no_recent_items" });
  });

  it("marks a valid feed with only old items as quiet, also when the relay then fails", async () => {
    process.env.RELAY_URL = "https://relay.example";
    const old = rss(item("Summit communique published", new Date(Date.now() - 10 * 24 * 60 * 60 * 1000)));
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(old).mockResolvedValueOnce(new Response("bad gateway", { status: 502 })));
    const result = await fetchAllFeeds([source], new Map());
    expect(result.feedDiagnostics[0]).toMatchObject({ phase: "failed", error: "No items from the last 7 days", errorType: "no_recent_items" });
  });
});
