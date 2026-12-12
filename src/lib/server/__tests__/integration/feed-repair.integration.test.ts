import { describe, it, expect, beforeEach, afterAll, afterEach, vi } from "vitest";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { Pool } from "pg";
import {
  approveCandidate, loadCandidates, loadFeedRepairs, rejectCandidate, restoreAddress, saveSearch, setHold, type FeedCandidate,
} from "../../feed-repair";
import { runRepairSearch } from "../../feed-repair-search";
import type { SourceMeta } from "../../../types";
import { makePgSql, freshSchema, splitStatements, MIGRATIONS_DIR } from "../helpers/pg-sql";
import type { Sql } from "../../db";

const TEST_SCHEMA = "wd_test_feed_repair";
const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const pool = TEST_DATABASE_URL
  ? new Pool({ connectionString: TEST_DATABASE_URL, options: `-c search_path=${TEST_SCHEMA}` })
  : null;
const sql: Sql | null = pool ? makePgSql(pool) : null;
const NOW = new Date("2026-12-12T08:00:00Z");

function candidate(url: string, over: Partial<FeedCandidate> = {}): FeedCandidate {
  return { url, method: "link", itemsIn7d: 5, newestItemAt: "2026-12-12T06:00:00.000Z", titles: ["One", "Two"], ...over };
}

afterAll(async () => {
  await pool?.end();
});

describe.skipIf(!TEST_DATABASE_URL)("feed repair storage (real Postgres)", () => {
  beforeEach(async () => {
    await freshSchema(pool!, TEST_SCHEMA);
  });

  it("saves a search, ranks the offers and replaces them on the next search", async () => {
    await saveSearch(sql!, "A", [candidate("https://g.example", { method: "google", itemsIn7d: 15 }), candidate("https://a.example/feed")], "Found 2.", NOW);
    let sets = await loadCandidates(sql!);
    expect(sets.offered.get("A")!.map((c) => c.url)).toEqual(["https://a.example/feed", "https://g.example"]);
    expect(sets.offered.get("A")![0]).toEqual(candidate("https://a.example/feed"));
    expect((await loadFeedRepairs(sql!)).get("A")).toMatchObject({ searchedAt: NOW.toISOString(), searchNote: "Found 2.", url: null, hold: null });

    await saveSearch(sql!, "A", [candidate("https://a.example/rss")], "Found 1.", new Date("2026-12-13T08:00:00Z"));
    sets = await loadCandidates(sql!);
    expect(sets.offered.get("A")!.map((c) => c.url)).toEqual(["https://a.example/rss"]);
  });

  it("keeps a rejected address rejected through later searches", async () => {
    await saveSearch(sql!, "A", [candidate("https://a.example/feed")], "Found 1.", NOW);
    expect(await rejectCandidate(sql!, "A", "https://a.example/feed")).toBe(true);
    expect(await rejectCandidate(sql!, "A", "https://a.example/feed")).toBe(false);
    await saveSearch(sql!, "A", [], "Found none.", NOW);
    const sets = await loadCandidates(sql!);
    expect(sets.offered.get("A")).toBeUndefined();
    expect([...sets.rejected.get("A")!]).toEqual(["https://a.example/feed"]);
  });

  it("approves only an address on offer, clears the other offers and the search", async () => {
    await saveSearch(sql!, "A", [candidate("https://a.example/feed"), candidate("https://a.example/rss")], "Found 2.", NOW);
    await saveSearch(sql!, "B", [candidate("https://b.example/feed")], "Found 1.", NOW);
    await setHold(sql!, "A", "kept");
    expect(await approveCandidate(sql!, "A", "https://b.example/feed", "https://a.example/old", NOW)).toBe(false);
    expect(await approveCandidate(sql!, "A", "https://a.example/rss", "https://a.example/old", new Date("2026-12-12T09:00:00Z"))).toBe(true);
    expect((await loadFeedRepairs(sql!)).get("A")).toEqual({
      url: "https://a.example/rss", replaces: "https://a.example/old", approvedAt: "2026-12-12T09:00:00.000Z",
      hold: null, searchedAt: null, searchNote: null,
    });
    const sets = await loadCandidates(sql!);
    expect(sets.offered.get("A")).toBeUndefined();
    expect(sets.offered.get("B")).toHaveLength(1);
  });

  it("refuses to approve a rejected address", async () => {
    await saveSearch(sql!, "A", [candidate("https://a.example/feed")], "Found 1.", NOW);
    await rejectCandidate(sql!, "A", "https://a.example/feed");
    expect(await approveCandidate(sql!, "A", "https://a.example/feed", "https://a.example/old", NOW)).toBe(false);
    expect((await loadFeedRepairs(sql!)).get("A")!.url).toBeNull();
  });

  it("refuses an address that another feed uses already", async () => {
    await saveSearch(sql!, "A", [candidate("https://shared.example/feed")], "Found 1.", NOW);
    await saveSearch(sql!, "B", [candidate("https://shared.example/feed")], "Found 1.", NOW);
    expect(await approveCandidate(sql!, "A", "https://shared.example/feed", "https://a.example/old", NOW)).toBe(true);
    expect(await approveCandidate(sql!, "B", "https://shared.example/feed", "https://b.example/old", NOW)).toBe(false);
    expect((await loadFeedRepairs(sql!)).get("B")!.url).toBeNull();
  });

  it("does not offer again an address approved while the search ran", async () => {
    await saveSearch(sql!, "A", [candidate("https://a.example/feed")], "Found 1.", NOW);
    await approveCandidate(sql!, "A", "https://a.example/feed", "https://a.example/old", NOW);
    await saveSearch(sql!, "A", [candidate("https://a.example/feed"), candidate("https://a.example/rss")], "Found 2.", NOW);
    expect((await loadCandidates(sql!)).offered.get("A")!.map((c) => c.url)).toEqual(["https://a.example/rss"]);
    expect((await loadFeedRepairs(sql!)).get("A")!.url).toBe("https://a.example/feed");
  });

  it("restores the file's address and says when there is none to restore", async () => {
    await saveSearch(sql!, "A", [candidate("https://a.example/feed")], "Found 1.", NOW);
    await approveCandidate(sql!, "A", "https://a.example/feed", "https://a.example/old", NOW);
    expect(await restoreAddress(sql!, "A")).toBe(true);
    expect((await loadFeedRepairs(sql!)).get("A")).toMatchObject({ url: null, replaces: null, approvedAt: null });
    expect(await restoreAddress(sql!, "A")).toBe(false);
    expect(await restoreAddress(sql!, "Z")).toBe(false);
  });

  it("sets and clears a hold without touching the approved address", async () => {
    await saveSearch(sql!, "A", [candidate("https://a.example/feed")], "Found 1.", NOW);
    await approveCandidate(sql!, "A", "https://a.example/feed", "https://a.example/old", NOW);
    await setHold(sql!, "A", "off");
    const approved = { url: "https://a.example/feed", approvedAt: NOW.toISOString() };
    expect((await loadFeedRepairs(sql!)).get("A")).toMatchObject({ ...approved, hold: "off" });
    await setHold(sql!, "A", null);
    expect((await loadFeedRepairs(sql!)).get("A")).toMatchObject({ ...approved, hold: null });
    await setHold(sql!, "C", "kept");
    expect((await loadFeedRepairs(sql!)).get("C")).toMatchObject({ url: null, hold: "kept", searchedAt: null });
  });

  it("migration 015 runs again without error", async () => {
    const text = await readFile(path.join(MIGRATIONS_DIR, "015_feed_repair.sql"), "utf8");
    for (const statement of splitStatements(text)) await pool!.query(statement);
    await setHold(sql!, "A", "kept");
    expect((await loadFeedRepairs(sql!)).size).toBe(1);
  });
});

function source(name: string): SourceMeta {
  return { name, category: "News", tier: "1", type: "RSS", url: `https://${name}.example/rss` };
}

async function addCheck(name: string, checkedAt: string, okAt: string | null): Promise<void> {
  await sql!`
    INSERT INTO feed_checks_daily (source_name, day, checks, failures, last_checked_at, last_ok_at, last_error)
    VALUES (${name}, ${checkedAt}::date, 1, ${okAt === null ? 1 : 0}, ${checkedAt}::timestamptz, ${okAt}::timestamptz, NULL)
  `;
}

function rss(): Response {
  const item = `<item><title>Ceasefire talks resume</title><link>https://x.example/1</link><pubDate>${new Date().toUTCString()}</pubDate></item>`;
  return new Response(`<rss><channel>${item}</channel></rss>`, { status: 200 });
}

describe.skipIf(!TEST_DATABASE_URL)("replacement search run (real Postgres)", () => {
  beforeEach(async () => {
    await freshSchema(pool!, TEST_SCHEMA);
  });

  afterEach(() => vi.unstubAllGlobals());

  it("searches broken and silent feeds, saves what it finds and skips other feeds' and rejected addresses", async () => {
    const now = Date.now();
    const at = new Date(now - 60_000).toISOString();
    await addCheck("a", at, null); // broken: never fetched
    await addCheck("b", at, at); // silent: fetched, no articles
    await addCheck("c", at, at);
    await sql!`INSERT INTO articles (content_hash, title_signature, title, link, first_seen_at, source_name, source_category, source_tier)
      VALUES ('h', 'h', 'T', 'https://c.example/1', ${at}::timestamptz, 'c', 'News', '1')`; // c is ok
    await saveSearch(sql!, "b", [candidate("https://b.example/feed")], "Found 1.", new Date(now - 86_400_000));
    await rejectCandidate(sql!, "b", "https://b.example/feed");
    const fetchMock = vi.fn(async (url: string) => {
      if (url === "https://a.example/feed" || url === "https://b.example/feed" || url === "https://b.example/rss.xml") return rss();
      return new Response("missing", { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);
    const sources = [source("a"), source("b"), source("c"), { ...source("d"), url: "https://b.example/rss.xml" }];

    const run = await runRepairSearch(sql!, { sources, clock: () => now, deadline: now });

    expect(run).toEqual({ total: 2, searched: 2, withOffer: 1, left: 0 });
    const fetched = fetchMock.mock.calls.map((c) => c[0]);
    expect(fetched).not.toContain("https://b.example/feed"); // rejected
    expect(fetched).not.toContain("https://b.example/rss"); // b's own address
    expect(fetched).not.toContain("https://b.example/rss.xml"); // feed d's address
    expect(fetched.some((u) => u.startsWith("https://c.example"))).toBe(false);
    const sets = await loadCandidates(sql!);
    expect(sets.offered.get("a")!.map((c) => c.url)).toEqual(["https://a.example/feed"]);
    expect(sets.offered.get("b")).toBeUndefined();
    const repairs = await loadFeedRepairs(sql!);
    expect(repairs.get("b")!.searchNote).toMatch(/^None of 5 addresses gave articles/);
  });

  it("searches a replaced feed on the publisher's site and may offer the file's address back", async () => {
    const now = Date.now();
    const at = new Date(now - 60_000).toISOString();
    await saveSearch(sql!, "a", [candidate("https://feeds.host.example/a")], "Found 1.", new Date(now - 86_400_000));
    await approveCandidate(sql!, "a", "https://feeds.host.example/a", "https://a.example/rss", new Date(now - 86_400_000));
    await addCheck("a", at, null); // the approved address broke too
    const fetchMock = vi.fn(async (url: string) => {
      if (url === "https://a.example/rss") return rss();
      return new Response("missing", { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);

    await runRepairSearch(sql!, { sources: [source("a")], clock: () => now, deadline: now });

    const fetched = fetchMock.mock.calls.map((c) => c[0]);
    expect(fetched).toContain("https://a.example"); // the publisher's home page, not feeds.host.example
    expect(fetched).not.toContain("https://feeds.host.example/a"); // the current address
    expect((await loadCandidates(sql!)).offered.get("a")!.map((c) => c.url)).toEqual(["https://a.example/rss"]);
  });

  it("starts no feed after the deadline", async () => {
    const now = Date.now();
    await addCheck("a", new Date(now - 60_000).toISOString(), null);
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const run = await runRepairSearch(sql!, { sources: [source("a")], clock: () => now, deadline: now - 1 });
    expect(run).toEqual({ total: 1, searched: 0, withOffer: 0, left: 1 });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
