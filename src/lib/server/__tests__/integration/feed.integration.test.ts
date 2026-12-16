import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { Pool } from "pg";
import { makePgSql, freshSchema } from "../helpers/pg-sql";
import { loadFeed } from "../../feed";
import { decideCandidate, loadCandidate } from "../../candidate-actions";
import type { Sql } from "../../db";

// Newsfeed name tags on real Postgres: a row shows the names extraction
// linked to it (candidate_articles), however many other names exist.
const TEST_SCHEMA = "wd_test_feed";
const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const pool = TEST_DATABASE_URL
  ? new Pool({ connectionString: TEST_DATABASE_URL, options: `-c search_path=${TEST_SCHEMA}` })
  : null;
const sql: Sql | null = pool ? makePgSql(pool) : null;

let seq = 0;

async function insertArticle(title: string, dupGroupId: number | null = null): Promise<number> {
  seq += 1;
  const [row] = await sql!`
    INSERT INTO articles (content_hash, title_signature, title, link, published_at, source_name, source_category, source_tier, first_seen_at, dup_group_id)
    VALUES (${`h${seq}`}, ${`s${seq}`}, ${title}, ${`https://x.example/${seq}`}, now(), 'Wire', 'world', '1',
            now() - make_interval(secs => ${100 - seq}::int), ${dupGroupId})
    RETURNING id
  `;
  return Number(row.id);
}

async function insertCandidate(norm: string, display: string, mentions: number, articleIds: number[]): Promise<void> {
  await sql!`
    INSERT INTO entity_candidates (name_norm, display_name, type_hint, first_seen_at, last_seen_at, mention_count, source_names, day_count, sample_titles)
    VALUES (${norm}, ${display}, 'other', now(), now(), ${mentions}, '{}', 1, '{}')
  `;
  for (const id of articleIds) await sql!`INSERT INTO candidate_articles (name_norm, article_id) VALUES (${norm}, ${id})`;
}

describe.skipIf(!TEST_DATABASE_URL)("feed name tags (real Postgres)", () => {
  const ids: Record<string, number> = {};

  beforeAll(async () => {
    await freshSchema(pool!, TEST_SCHEMA);
    // 3,001 names seen today and mentioned more often than Math 55: the old
    // read-time list kept the top 3,000 by mentions and dropped Math 55.
    await sql!`
      INSERT INTO entity_candidates (name_norm, display_name, type_hint, first_seen_at, last_seen_at, mention_count, source_names, day_count, sample_titles)
      SELECT 'filler ' || g, 'Filler ' || g, 'other', now(), now(), 2 + g % 49, '{}', 1, '{}' FROM generate_series(1, 3001) g
    `;
    ids.head = await insertArticle("How AI is impacting Math 55 at Harvard");
    ids.member = await insertArticle("How AI is impacting Math 55 at Harvard - Other Outlet", ids.head);
    ids.unlinked = await insertArticle("Math 55 alumni react in the press");
    ids.junk = await insertArticle("In The news today");
    await insertCandidate("math 55", "Math 55", 1, [ids.head]);
    await insertCandidate("in the", "In The", 1, [ids.junk]);
  });

  afterAll(async () => {
    await pool?.end();
  });

  async function tagsById(): Promise<Map<number, string[]>> {
    const feed = await loadFeed(sql!, { limit: 10, before: null, after: null, q: null, scope: "world" });
    return new Map(feed.items.map((a) => [Number(a.id), a.candidates.map((c) => c.name)]));
  }

  it("shows a once-mentioned name on the article it was found in", async () => {
    expect((await tagsById()).get(ids.head)).toEqual(["Math 55"]);
  });

  it("shows the head's names on a duplicate row", async () => {
    expect((await tagsById()).get(ids.member)).toEqual(["Math 55"]);
  });

  it("keeps a name on a duplicate row after the owner tracks it", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ search: [] }) }));
    await insertCandidate("k3", "K3", 1, [ids.head]);
    const candidate = await loadCandidate(sql!, "k3");
    await decideCandidate(sql!, candidate!, "watch", new Date());
    vi.unstubAllGlobals();
    const feed = await loadFeed(sql!, { limit: 10, before: null, after: null, q: null, scope: "world" });
    const member = feed.items.find((a) => Number(a.id) === ids.member);
    expect(member?.entities.map((e) => [e.name, e.status])).toEqual([["K3", "tracked"]]);
  });

  it("names the maker that made ingest track a product", async () => {
    const [maker] = await sql!`INSERT INTO entities (canonical_name, type) VALUES ('Maker Labs', 'company') RETURNING id`;
    await sql!`UPDATE entities SET tracked_via = ${maker.id} WHERE canonical_name = 'K3'`;
    const feed = await loadFeed(sql!, { limit: 10, before: null, after: null, q: null, scope: "world" });
    const head = feed.items.find((a) => Number(a.id) === ids.head);
    expect(head?.entities.map((e) => [e.name, e.trackedVia])).toEqual([["K3", "Maker Labs"]]);
    await sql!`UPDATE entities SET attention = 'priority' WHERE canonical_name = 'K3'`;
    const after = await loadFeed(sql!, { limit: 10, before: null, after: null, q: null, scope: "world" });
    const row = after.items.find((a) => Number(a.id) === ids.head);
    expect(row?.entities.map((e) => [e.name, e.trackedVia])).toEqual([["K3", null]]);
    await sql!`UPDATE entities SET attention = 'watch' WHERE canonical_name = 'K3'`;
  });

  it("does not copy a name to another article whose text contains it", async () => {
    const tags = await tagsById();
    expect(tags.get(ids.unlinked)).toEqual([]);
    expect(tags.get(ids.junk)).toEqual(["In The"]);
  });

  async function pendingById(): Promise<Map<number, boolean>> {
    const feed = await loadFeed(sql!, { limit: 10, before: null, after: null, q: null, scope: "world" });
    return new Map(feed.items.map((a) => [Number(a.id), a.namesPending]));
  }

  it("marks a row as finding names until its head is read", async () => {
    let pending = await pendingById();
    expect([pending.get(ids.head), pending.get(ids.member), pending.get(ids.unlinked)]).toEqual([true, true, true]);
    await sql!`UPDATE articles SET entities_processed_at = now() WHERE id = ${ids.head}`;
    pending = await pendingById();
    expect([pending.get(ids.head), pending.get(ids.member), pending.get(ids.unlinked)]).toEqual([false, false, true]);
  });

  it("does not mark a row that is too old for extraction", async () => {
    await sql!`UPDATE articles SET first_seen_at = now() - interval '7 hours' WHERE id = ${ids.unlinked}`;
    const feed = await loadFeed(sql!, { limit: 10, before: null, after: null, q: null, scope: "world" });
    expect(feed.items.find((a) => Number(a.id) === ids.unlinked)?.namesPending).toBe(false);
  });
});
