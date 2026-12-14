import { describe, it, expect, beforeEach, afterAll } from "vitest";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { Pool } from "pg";
import { makePgSql, freshSchema, splitStatements, MIGRATIONS_DIR } from "@/lib/server/__tests__/helpers/pg-sql";
import type { Sql } from "@/lib/server/db";
import { loadFeed, type FeedParams } from "@/lib/server/feed";
import { loadAiTaggingStatus, tagUntaggedArticles } from "@/lib/ai/tagging";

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
