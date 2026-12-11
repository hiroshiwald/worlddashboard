import { describe, it, expect, vi, afterEach } from "vitest";
import { fetchAllFeeds, type CacheEntry } from "../feed-fetcher";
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
    expect(result.feedDiagnostics[0]).toMatchObject({ phase: "failed", error: "The answer holds no feed items" });
  });

  it("marks a valid feed with only old items as quiet, also when the relay then fails", async () => {
    process.env.RELAY_URL = "https://relay.example";
    const old = rss(item("Summit communique published", new Date(Date.now() - 10 * 24 * 60 * 60 * 1000)));
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(old).mockResolvedValueOnce(new Response("bad gateway", { status: 502 })));
    const result = await fetchAllFeeds([source], new Map());
    expect(result.feedDiagnostics[0]).toMatchObject({ phase: "failed", error: "No items from the last 7 days", errorType: "no_recent_items" });
  });
});
