import sourcesData from "@/lib/sources-data.json";
import { FETCH_HEADERS } from "@/lib/feed-fetcher";
import { stripHtml } from "@/lib/xml-helpers";
import type { Sql } from "./db";
import { LOOKBACK_HOURS } from "./entity-ingest";

// Some first-party feeds (Hugging Face Blog, Google DeepMind Blog) send only a
// title. The names of a new model or its authors are then in the post itself
// ("RAD-TFM", "IBM Research"), so the LLM reads the opening of the post.

export const MAX_EXCERPT_CHARS = 1500;
// The opening is near the top; a cap also bounds the regex work on a huge page.
const MAX_PAGE_CHARS = 500_000;
export const MAX_PAGES_PER_RUN = 8;
const FETCH_TIMEOUT_MS = 8000;
const MIN_PARAGRAPH_CHARS = 40;

/** Feed host per first-party source (one with an actor in sources-data.json). */
const FEED_HOST_BY_SOURCE = new Map<string, string>();
for (const source of sourcesData as Record<string, unknown>[]) {
  if (typeof source.actor !== "string" || typeof source.name !== "string" || typeof source.url !== "string") continue;
  FEED_HOST_BY_SOURCE.set(source.name, bareHost(new URL(source.url).hostname));
}

function bareHost(hostname: string): string {
  return hostname.toLowerCase().replace(/^www\./, "");
}

/** Pure. True for an https link on the feed's own site or a subdomain of it:
 * a feed cannot send ingest to another host. */
export function isOwnSiteLink(link: string, sourceName: string): boolean {
  const feedHost = FEED_HOST_BY_SOURCE.get(sourceName);
  if (feedHost === undefined) return false;
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    return false;
  }
  if (url.protocol !== "https:") return false;
  const host = bareHost(url.hostname);
  return host === feedHost || host.endsWith(`.${feedHost}`);
}

function metaDescription(html: string): string {
  const tag = /<meta\b[^>]*(?:property|name)=["'](?:og:description|description)["'][^>]*>/i.exec(html);
  if (tag === null) return "";
  const content = /\bcontent=(?:"([^"]*)"|'([^']*)')/i.exec(tag[0]);
  if (content === null) return "";
  return stripHtml(content[1] ?? content[2]);
}

function paragraphs(html: string): string[] {
  const body = html.replace(/<(script|style|nav|header|footer)\b[\s\S]*?<\/\1>/gi, " ");
  const found: string[] = [];
  for (const match of body.matchAll(/<p(?:\s[^>]*)?>([\s\S]*?)<\/p>/gi)) {
    const text = stripHtml(match[1]);
    if (text.length >= MIN_PARAGRAPH_CHARS) found.push(text);
  }
  return found;
}

/** Pure. The page's description and its first paragraphs, cut at a word end
 * near MAX_EXCERPT_CHARS. Short paragraphs (menus, bylines) are skipped. */
export function extractExcerpt(html: string): string {
  const text = [metaDescription(html), ...paragraphs(html)].filter((t) => t !== "").join(" ");
  if (text.length <= MAX_EXCERPT_CHARS) return text;
  const cut = text.slice(0, MAX_EXCERPT_CHARS);
  const lastSpace = cut.lastIndexOf(" ");
  if (lastSpace <= 0) return cut;
  return cut.slice(0, lastSpace);
}

// fetch follows redirects: Google DeepMind Blog posts move to blog.google,
// so the final page may be on another host; it must still be https.
async function fetchExcerpt(link: string): Promise<string> {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(link, { signal: ac.signal, headers: { ...FETCH_HEADERS, Accept: "text/html" }, cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    if (res.url !== "" && !res.url.startsWith("https://")) throw new Error("redirect left https");
    const html = await res.text();
    return extractExcerpt(html.slice(0, MAX_PAGE_CHARS));
  } finally {
    clearTimeout(timer);
  }
}

/** Unread heads of first-party feeds that sent no summary, young enough for
 * extraction, newest first. */
async function selectExcerptRows(sql: Sql): Promise<{ id: number; link: string; sourceName: string }[]> {
  const rows = await sql`
    SELECT id, link, source_name FROM articles
    WHERE source_name = ANY(${Array.from(FEED_HOST_BY_SOURCE.keys())}::text[])
      AND dup_group_id IS NULL
      AND entities_processed_at IS NULL
      AND page_excerpt IS NULL
      AND COALESCE(summary, '') = ''
      AND first_seen_at >= now() - make_interval(hours => ${LOOKBACK_HOURS}::int)
    ORDER BY first_seen_at DESC, id DESC
    LIMIT ${MAX_PAGES_PER_RUN}::int`;
  return rows.map((row) => ({ id: Number(row.id), link: String(row.link), sourceName: String(row.source_name) }));
}

/** Reads the opening of up to MAX_PAGES_PER_RUN posts and stores it. A post
 * that cannot be read stores "" so no later run fetches it again; the LLM
 * then reads its title only, as before. */
export async function fillPageExcerpts(sql: Sql): Promise<{ read: number; failed: number }> {
  const rows = await selectExcerptRows(sql);
  const outcomes = await Promise.all(rows.map(async (row) => {
    if (!isOwnSiteLink(row.link, row.sourceName)) return { id: row.id, excerpt: "", error: "link is not on the feed's site" };
    try {
      return { id: row.id, excerpt: await fetchExcerpt(row.link), error: null };
    } catch (err) {
      return { id: row.id, excerpt: "", error: err instanceof Error ? err.message : String(err) };
    }
  }));
  for (const o of outcomes) {
    if (o.error !== null) console.warn(`[ingest] read-excerpts: article ${o.id} not read: ${o.error}`);
  }
  await sql`
    UPDATE articles a SET page_excerpt = u.excerpt
    FROM UNNEST(${outcomes.map((o) => o.id)}::bigint[], ${outcomes.map((o) => o.excerpt)}::text[]) AS u(id, excerpt)
    WHERE a.id = u.id`;
  const failed = outcomes.filter((o) => o.error !== null).length;
  return { read: outcomes.length - failed, failed };
}
