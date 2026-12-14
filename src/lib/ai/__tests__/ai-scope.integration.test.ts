import { describe, it, expect, beforeEach, afterAll } from "vitest";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { Pool } from "pg";
import { makePgSql, freshSchema, splitStatements, MIGRATIONS_DIR } from "@/lib/server/__tests__/helpers/pg-sql";
import type { Sql } from "@/lib/server/db";
import { loadFeed, type FeedParams } from "@/lib/server/feed";
import { loadAiTaggingStatus, tagUntaggedArticles } from "@/lib/ai/tagging";
import { loadGraph } from "@/lib/server/graph";
import { loadEmerging } from "@/lib/server/emerging";

// Migration 016, the batch tagger and the Newsfeed query in AI scope, on a real Postgres.
const TEST_SCHEMA = "wd_test_ai_scope";
const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const pool = TEST_DATABASE_URL
  ? new Pool({ connectionString: TEST_DATABASE_URL, options: `-c search_path=${TEST_SCHEMA}` })
  : null;
const sql: Sql | null = pool ? makePgSql(pool) : null;

interface Seed {
  title: string;
  isAi: boolean | null;
  minutesAgo: number;
  category?: string;
}

async function addArticle(seed: Seed): Promise<string> {
  const hash = createHash("sha256").update(seed.title).digest("hex");
  const at = new Date(Date.now() - seed.minutesAgo * 60_000).toISOString();
  const rows = await sql!`
    INSERT INTO articles (content_hash, title_signature, title, link, first_seen_at, source_name, source_category, source_tier, is_ai)
    VALUES (${hash}, ${hash}, ${seed.title}, ${`https://x.example/${hash}`}, ${at}::timestamptz, 'Wire', ${seed.category ?? "News"}, '1', ${seed.isAi})
    RETURNING id`;
  return String(rows[0].id);
}

async function addEntity(name: string, articleId: string): Promise<void> {
  const [row] = await sql!`INSERT INTO entities (canonical_name, type) VALUES (${name}, 'person') RETURNING id`;
  await sql!`INSERT INTO article_entities (article_id, entity_id) VALUES (${articleId}, ${row.id})`;
}

async function addCandidate(name: string, articleId: string, title: string): Promise<void> {
  const norm = name.toLowerCase();
  await sql!`INSERT INTO entity_candidates (name_norm, display_name, type_hint, first_seen_at, last_seen_at, mention_count, source_names, day_count, sample_titles)
    VALUES (${norm}, ${name}, 'organization', now(), now(), 2, ARRAY['Wire'], 1, ${[title]}::text[])`;
  await sql!`INSERT INTO candidate_articles (name_norm, article_id) VALUES (${norm}, ${articleId})`;
}

function feedParams(overrides: Partial<FeedParams>): FeedParams {
  return { limit: 10, before: null, after: null, q: null, scope: "ai", ...overrides };
}

async function titles(params: FeedParams): Promise<string[]> {
  return (await loadFeed(sql!, params)).items.map((a) => a.title);
}

describe.skipIf(!TEST_DATABASE_URL)("AI scope (real Postgres)", () => {
  beforeEach(async () => {
    await freshSchema(pool!, TEST_SCHEMA);
  });

  afterAll(async () => {
    await pool?.end();
  });

  it("runs migration 016 a second time without error", async () => {
    const text = await readFile(path.join(MIGRATIONS_DIR, "016_articles_is_ai.sql"), "utf8");
    for (const statement of splitStatements(text)) await pool!.query(statement);
    const [col] = await sql!`SELECT is_nullable FROM information_schema.columns WHERE table_schema = ${TEST_SCHEMA} AND table_name = 'articles' AND column_name = 'is_ai'`;
    expect(col.is_nullable).toBe("YES");
  });

  it("tags untagged rows newest first, in bounded batches, and records the start once", async () => {
    await addArticle({ title: "Rain expected", isAi: null, minutesAgo: 30 });
    await addArticle({ title: "OpenAI ships a model", isAi: null, minutesAgo: 20 });
    await addArticle({ title: "Weekly roundup", isAi: null, minutesAgo: 10, category: "AI" });
    const first = new Date("2026-12-14T10:00:00Z");

    expect(await tagUntaggedArticles(sql!, first, 2)).toBe(2);
    expect(await loadAiTaggingStatus(sql!)).toEqual({ startedAt: first.toISOString(), untagged: 1 });
    const tagged = await sql!`SELECT title, is_ai FROM articles ORDER BY id`;
    expect(tagged.map((r) => r.is_ai)).toEqual([null, true, true]);

    expect(await tagUntaggedArticles(sql!, new Date("2026-12-14T11:00:00Z"), 2)).toBe(1);
    expect(await loadAiTaggingStatus(sql!)).toEqual({ startedAt: first.toISOString(), untagged: 0 });
    const [rain] = await sql!`SELECT is_ai FROM articles WHERE title = 'Rain expected'`;
    expect(rain.is_ai).toBe(false);
  });

  it("shows only is_ai rows in every Newsfeed query in AI scope, and every row in World", async () => {
    await addArticle({ title: "Old AI story", isAi: true, minutesAgo: 50 });
    await addArticle({ title: "Old world story", isAi: false, minutesAgo: 40 });
    const middle = await addArticle({ title: "Middle AI story", isAi: true, minutesAgo: 30 });
    await addArticle({ title: "Untagged story", isAi: null, minutesAgo: 20 });
    await addArticle({ title: "New AI story", isAi: true, minutesAgo: 10 });
    const [row] = await sql!`SELECT first_seen_at FROM articles WHERE id = ${middle}`;
    const cursor = { firstSeenAt: (row.first_seen_at as Date).toISOString(), id: middle };

    expect(await titles(feedParams({}))).toEqual(["New AI story", "Middle AI story", "Old AI story"]);
    expect(await titles(feedParams({ before: cursor }))).toEqual(["Old AI story"]);
    expect(await titles(feedParams({ after: cursor }))).toEqual(["New AI story"]);
    expect(await titles(feedParams({ q: "story" }))).toEqual(["New AI story", "Middle AI story", "Old AI story"]);
    expect(await titles(feedParams({ scope: "world" }))).toHaveLength(5);
  });

  it("narrows the Entity map graph and Emerging to names in AI articles", async () => {
    const aiArticle = await addArticle({ title: "Ada Quill joins the lab", isAi: true, minutesAgo: 30 });
    const worldArticle = await addArticle({ title: "Bo Rennet wins the race", isAi: false, minutesAgo: 20 });
    await addEntity("Ada Quill", aiArticle);
    await addEntity("Bo Rennet", worldArticle);
    await addCandidate("Kepler Labs", aiArticle, "Ada Quill joins the lab");
    await addCandidate("Rennet Motors", worldArticle, "Bo Rennet wins the race");
    const now = new Date();
    const graphNames = async (ai: boolean) => (await loadGraph(sql!, now, ai)).nodes.map((n) => n.name).sort();
    const emergingNames = async (ai: boolean) => (await loadEmerging(sql!, 7, now, ai)).items.map((i) => i.name).sort();

    expect(await graphNames(true)).toEqual(["Ada Quill"]);
    expect(await graphNames(false)).toEqual(["Ada Quill", "Bo Rennet"]);
    expect(await emergingNames(true)).toEqual(["Ada Quill", "Kepler Labs"]);
    expect(await emergingNames(false)).toEqual(["Ada Quill", "Bo Rennet", "Kepler Labs", "Rennet Motors"]);
  });

  it("serves the AI page from the partial index once the scope folds to is_ai IS TRUE", async () => {
    const client = await pool!.connect();
    try {
      await client.query("SET enable_seqscan = off");
      const query = "EXPLAIN SELECT id FROM articles WHERE ($1::boolean IS FALSE OR is_ai IS TRUE) ORDER BY first_seen_at DESC LIMIT 51";
      const ai = (await client.query(query, [true])).rows.map((r) => r["QUERY PLAN"]).join("\n");
      const world = (await client.query(query, [false])).rows.map((r) => r["QUERY PLAN"]).join("\n");
      expect(ai).toContain("articles_ai_first_seen_at_idx");
      expect(world).not.toContain("articles_ai_first_seen_at_idx");
    } finally {
      await client.query("RESET enable_seqscan");
      client.release();
    }
  });
});
