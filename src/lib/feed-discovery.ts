import { FETCH_HEADERS, fetchDirect } from "./feed-fetcher";
import type { SourceMeta } from "./types";
import type { CandidateMethod, FeedCandidate } from "./server/feed-repair";

// Finds working replacement addresses for one feed. Order of the search:
// 1. the feed links of the publisher's home page (<link rel="alternate"> and
//    links whose address names rss, feed or atom),
// 2. the usual feed paths on the publisher's site,
// 3. a Google News search for the publisher's site.
// Each address is fetched and parsed exactly as ingest does (fetchDirect), and
// it is offered only if it gives at least one article from the last 7 days.

const HOME_TIMEOUT_MS = 5000;
const MAX_HTML_CHARS = 1_000_000;
const MAX_PAGE_LINKS = 6;
const MAX_URL_LENGTH = 2000; // feed_candidates.url is in a btree primary key
const SAMPLE_TITLES = 3;
export const COMMON_PATHS = ["/feed", "/rss", "/rss.xml", "/feed.xml", "/atom.xml", "/index.xml", "/feeds/posts/default"];

export interface Address {
  url: string;
  method: CandidateMethod;
}

export interface SearchResult {
  found: FeedCandidate[];
  /** What the search did, in plain words, for the Status tab. */
  note: string;
}

function parseUrl(raw: string, base?: string): URL | null {
  try {
    return new URL(raw, base);
  } catch {
    return null; // not an address: the caller skips it
  }
}

// A redirect is not checked again (fetch follows it), and a public name can
// resolve to a private address. On Vercel the function has no private
// network to reach, and a fetched answer reaches the admin only as a feed
// with dated articles.
function isPublicHttp(url: URL): boolean {
  if (url.protocol !== "https:" && url.protocol !== "http:") return false;
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  if (host === "localhost" || /\.(localhost|local|internal)$/.test(host)) return false;
  if (/^[\d.]+$/.test(host) || host.includes(":") || host.startsWith("[")) return false; // IP literals
  return host.includes(".");
}

/** Pure. The publisher's home page: the source's `site`, the site named in a
 * Google News search (`site:example.com`), or the origin of the feed address. */
export function siteOf(source: SourceMeta): string | null {
  if (source.site !== undefined) return parseUrl(source.site)?.origin ?? null;
  const feed = parseUrl(source.url);
  if (feed === null) return null;
  if (feed.hostname !== "news.google.com") return feed.origin;
  const named = /(?:^|\s)site:(\S+)/.exec(feed.searchParams.get("q") ?? "");
  if (named === null) return null;
  return parseUrl(`https://${named[1]}`)?.origin ?? null;
}

/** Pure. A Google News search for the site's articles. */
export function googleNewsUrl(site: string): string {
  const host = new URL(site).hostname.replace(/^www\./, "");
  return `https://news.google.com/rss/search?q=site:${host}&hl=en-US&gl=US&ceid=US:en`;
}

function attribute(tag: string, name: string): string | null {
  const match = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i").exec(tag);
  if (match === null) return null;
  return match.slice(1).find((value) => value !== undefined) ?? null;
}

function onSite(url: URL, site: URL): boolean {
  const host = site.hostname.replace(/^www\./, "");
  return url.hostname === host || url.hostname.endsWith(`.${host}`);
}

/** Pure. Feed addresses that a home page names: <link rel="alternate"> tags
 * of an RSS or Atom type first (on any host: the publisher declares them),
 * then links on the site whose address names rss, feed or atom. */
export function feedLinksIn(html: string, base: string): string[] {
  const declared: string[] = [];
  for (const [tag] of html.matchAll(/<link\b[^>]*>/gi)) {
    const rel = attribute(tag, "rel") ?? "";
    const type = attribute(tag, "type") ?? "";
    const href = attribute(tag, "href");
    if (href === null || !/\balternate\b/i.test(rel) || !/(rss|atom)\+xml/i.test(type)) continue;
    declared.push(href);
  }
  const linked: string[] = [];
  for (const [tag] of html.matchAll(/<a\b[^>]*>/gi)) {
    const href = attribute(tag, "href");
    if (href !== null && /(^|[/.?=_-])(rss|feeds?|atom)([/.?=_-]|$)/i.test(href)) linked.push(href);
  }
  const resolve = (hrefs: string[]) => hrefs
    .map((href) => parseUrl(href.replace(/&amp;/g, "&"), base))
    .filter((u): u is URL => u !== null);
  const site = new URL(base);
  const own = resolve(linked).filter((u) => onSite(u, site));
  return [...resolve(declared).slice(0, MAX_PAGE_LINKS), ...own.slice(0, MAX_PAGE_LINKS)].map((u) => u.href);
}

/** Pure. The feed's own path on the publisher's site when the feed's host is
 * another one (a mirror, or a retired host such as Azure's old CDN); null
 * when the feed is on the site already or is a Google News search. */
export function movedAddress(feedUrl: string, site: string): string | null {
  const feed = parseUrl(feedUrl);
  if (feed === null || feed.hostname === "news.google.com" || feed.origin === site) return null;
  return new URL(feed.pathname + feed.search, site).href;
}

/** Pure. The addresses to try, in search order, without duplicates, without
 * the excluded ones (the current address, rejected ones, other feeds' ones),
 * and only public http(s) addresses. */
export function addressesToTry(site: string, pageLinks: string[], moved: string | null, exclude: Set<string>): Address[] {
  const all: Address[] = [
    ...pageLinks.map((url) => ({ url, method: "link" as const })),
    ...[moved].filter((url): url is string => url !== null).map((url) => ({ url, method: "path" as const })),
    ...COMMON_PATHS.map((p) => ({ url: new URL(p, site).href, method: "path" as const })),
    { url: googleNewsUrl(site), method: "google" as const },
  ];
  const seen = new Set<string>();
  return all.filter((a) => {
    const parsed = parseUrl(a.url);
    if (parsed === null || !isPublicHttp(parsed) || a.url.length > MAX_URL_LENGTH) return false;
    if (seen.has(a.url) || exclude.has(a.url)) return false;
    seen.add(a.url);
    return true;
  });
}

async function fetchHomePage(site: string): Promise<{ html: string | null; note: string }> {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), HOME_TIMEOUT_MS);
  try {
    const res = await fetch(site, { signal: ac.signal, headers: FETCH_HEADERS, cache: "no-store" });
    if (!res.ok) return { html: null, note: `The home page ${site} answered HTTP ${res.status}.` };
    return { html: (await res.text()).slice(0, MAX_HTML_CHARS), note: `The home page ${site} loaded.` };
  } catch (e) {
    if (e instanceof Error && e.name === "AbortError") {
      return { html: null, note: `The home page ${site} did not answer within ${HOME_TIMEOUT_MS / 1000} seconds.` };
    }
    return { html: null, note: `The home page ${site} could not be reached.` };
  } finally {
    clearTimeout(timer);
  }
}

/** Pure. A title Postgres jsonb accepts: no lone surrogate (a cut through
 * an emoji) and no NUL. */
function storableTitle(title: string): string {
  return title.toWellFormed().replaceAll("\u0000", "");
}

/** Fetches and parses one address as ingest would. Null when it gives no
 * article with a real date from the last 7 days (the parser dates an undated
 * item "now" and marks it estimated). */
export async function checkAddress(source: SourceMeta, address: Address): Promise<FeedCandidate | null> {
  const outcome = await fetchDirect({ ...source, url: address.url, altUrl: undefined });
  if (!outcome.ok) return null;
  const dated = outcome.items.filter((i) => i.publishedEstimated !== true && Number.isFinite(Date.parse(i.published)));
  if (dated.length === 0) return null;
  const newest = Math.max(...dated.map((i) => Date.parse(i.published)));
  return {
    url: address.url,
    method: address.method,
    itemsIn7d: dated.length,
    newestItemAt: new Date(newest).toISOString(),
    titles: dated.slice(0, SAMPLE_TITLES).map((i) => storableTitle(i.title)),
  };
}

function plural(n: number, word: string): string {
  if (n === 1) return `1 ${word}`;
  return `${n} ${word}es`;
}

/** Searches for working replacement addresses of one feed. */
export async function searchFeed(source: SourceMeta, exclude: Set<string>): Promise<SearchResult> {
  const site = siteOf(source);
  if (site === null) return { found: [], note: "The feed's address names no site to search." };
  const home = await fetchHomePage(site);
  const addresses = addressesToTry(site, feedLinksIn(home.html ?? "", site), movedAddress(source.url, site), exclude);
  const checked = await Promise.all(addresses.map((a) => checkAddress(source, a)));
  const found = checked.filter((c): c is FeedCandidate => c !== null);
  if (found.length > 0) {
    return { found, note: `Found ${found.length} of ${plural(addresses.length, "address")} working. ${home.note}` };
  }
  return { found, note: `None of ${plural(addresses.length, "address")} gave articles from the last 7 days. ${home.note}` };
}
