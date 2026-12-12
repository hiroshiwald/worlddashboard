import { describe, it, expect, vi, afterEach } from "vitest";
import { addressesToTry, checkAddress, feedLinksIn, googleNewsUrl, movedAddress, searchFeed, siteOf, COMMON_PATHS } from "../feed-discovery";
import type { SourceMeta } from "../types";

const source: SourceMeta = { name: "A", category: "News", tier: "1", url: "https://a.example/old.xml", type: "RSS" };

function rss(title: string): Response {
  const item = `<item><title>${title}</title><link>https://a.example/${encodeURIComponent(title)}</link><pubDate>${new Date().toUTCString()}</pubDate></item>`;
  return new Response(`<rss><channel>${item}</channel></rss>`, { status: 200 });
}

afterEach(() => vi.unstubAllGlobals());

describe("siteOf", () => {
  it("uses the source's site, then the site a Google News search names, then the feed's origin", () => {
    expect(siteOf({ ...source, site: "https://apnews.com/hub/x" })).toBe("https://apnews.com");
    expect(siteOf({ ...source, url: "https://news.google.com/rss/search?q=when:24h+site:reuters.com&hl=en" })).toBe("https://reuters.com");
    expect(siteOf(source)).toBe("https://a.example");
  });
  it("is null when nothing names a site", () => {
    expect(siteOf({ ...source, url: "https://news.google.com/rss/search?q=ceasefire" })).toBeNull();
    expect(siteOf({ ...source, url: "not a url" })).toBeNull();
  });
});

describe("googleNewsUrl", () => {
  it("searches the site without its www prefix", () => {
    expect(googleNewsUrl("https://www.spiegel.de")).toBe("https://news.google.com/rss/search?q=site:spiegel.de&hl=en-US&gl=US&ceid=US:en");
  });
});

describe("feedLinksIn", () => {
  it("lists declared RSS and Atom links first, then feed-like page links, resolved against the site", () => {
    const html = `<a href="/about">About</a><a href="/world/rss.xml">RSS</a>
      <link rel="stylesheet" href="/x.css"><link type='application/atom+xml' rel='alternate' href='/atom'>
      <link rel="alternate" type="application/rss+xml" href="https://a.example/feed?x=1&amp;y=2">`;
    expect(feedLinksIn(html, "https://a.example")).toEqual([
      "https://a.example/atom",
      "https://a.example/feed?x=1&y=2",
      "https://a.example/world/rss.xml",
    ]);
  });
  it("keeps page links only on the site or its subdomains, and declared links on any host", () => {
    const html = `<link rel="alternate" type="application/rss+xml" href="https://feeds.feedburner.com/a">
      <a href="https://evil.example/rss">x</a><a href="https://news.a.example/rss">y</a><a href="https://www.a.example/feed">z</a>`;
    expect(feedLinksIn(html, "https://www.a.example")).toEqual([
      "https://feeds.feedburner.com/a",
      "https://news.a.example/rss",
      "https://www.a.example/feed",
    ]);
  });
  it("keeps at most six links of each kind", () => {
    const html = Array.from({ length: 9 }, (_, i) => `<a href="/rss/${i}">x</a>`).join("");
    expect(feedLinksIn(html, "https://a.example")).toHaveLength(6);
  });
});

describe("addressesToTry", () => {
  it("tries page links, then the usual paths, then Google News, without duplicates or excluded addresses", () => {
    const links = ["https://a.example/feed", "https://a.example/news.rss", "http://127.0.0.1/rss", "ftp://a.example/rss",
      "http://localhost./rss", "http://app.localhost/rss", "http://db.internal/rss"];
    const found = addressesToTry("https://a.example", links, null, new Set(["https://a.example/rss.xml"]));
    expect(found[0]).toEqual({ url: "https://a.example/feed", method: "link" });
    expect(found[1]).toEqual({ url: "https://a.example/news.rss", method: "link" });
    const paths = found.filter((a) => a.method === "path").map((a) => a.url);
    expect(paths).not.toContain("https://a.example/feed"); // already a page link
    expect(paths).not.toContain("https://a.example/rss.xml"); // excluded
    expect(paths).toHaveLength(COMMON_PATHS.length - 2);
    expect(found.at(-1)).toEqual({ url: googleNewsUrl("https://a.example"), method: "google" });
    expect(found.filter((a) => a.method === "link")).toHaveLength(2);
  });
});

describe("movedAddress", () => {
  it("puts a moved feed's path on the publisher's site", () => {
    expect(movedAddress("https://old-cdn.example/en-us/status/feed/?x=1", "https://status.example")).toBe("https://status.example/en-us/status/feed/?x=1");
  });
  it("is null for a feed on the site already or a Google News search", () => {
    expect(movedAddress("https://a.example/rss", "https://a.example")).toBeNull();
    expect(movedAddress("https://news.google.com/rss/search?q=site:a.example", "https://a.example")).toBeNull();
  });
  it("is tried first among the paths", () => {
    const found = addressesToTry("https://a.example", ["https://a.example/feed"], "https://a.example/status/feed/", new Set());
    expect(found.slice(0, 3)).toEqual([
      { url: "https://a.example/feed", method: "link" },
      { url: "https://a.example/status/feed/", method: "path" },
      { url: "https://a.example/rss", method: "path" },
    ]);
  });
});

describe("checkAddress", () => {
  const address = { url: "https://a.example/new.xml", method: "path" as const };
  it("counts only items with a real date: an undated item is not proof of a live feed", async () => {
    const undated = `<rss><channel><item><title>Evergreen page</title><link>https://a.example/e</link></item></channel></rss>`;
    vi.stubGlobal("fetch", vi.fn(async () => new Response(undated)));
    expect(await checkAddress(source, address)).toBeNull();
  });
  it("stores a title cut through an emoji without the broken half", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => rss("x".repeat(499) + "\u{1F600}")));
    const found = await checkAddress(source, address);
    expect(found!.titles[0].isWellFormed()).toBe(true);
    expect(found!.titles[0]).toBe("x".repeat(499) + "\uFFFD");
  });
});

describe("searchFeed", () => {
  it("offers each address that gives a recent article, with its titles", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url === "https://a.example") return new Response(`<link rel="alternate" type="application/rss+xml" href="/new.xml">`);
      if (url === "https://a.example/new.xml") return rss("Ceasefire talks resume");
      return new Response("missing", { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);
    const result = await searchFeed(source, new Set([source.url]));
    expect(result.found).toHaveLength(1);
    expect(result.found[0]).toMatchObject({ url: "https://a.example/new.xml", method: "link", itemsIn7d: 1, titles: ["Ceasefire talks resume"] });
    expect(result.note).toBe("Found 1 of 9 addresses working. The home page https://a.example loaded.");
    expect(fetchMock.mock.calls.map((c) => c[0])).not.toContain(source.url);
  });
  it("says what it tried when nothing works", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("down", { status: 503 })));
    const result = await searchFeed(source, new Set());
    expect(result.found).toEqual([]);
    expect(result.note).toBe("None of 8 addresses gave articles from the last 7 days. The home page https://a.example answered HTTP 503.");
  });
  it("searches nothing when the address names no site", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const result = await searchFeed({ ...source, url: "https://news.google.com/rss/search?q=x" }, new Set());
    expect(result).toEqual({ found: [], note: "The feed's address names no site to search." });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
