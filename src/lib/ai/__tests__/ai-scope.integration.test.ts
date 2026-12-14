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
import { searchEntities } from "@/lib/server/entity-admin";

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
  source?: string;
}

async function addArticle(seed: Seed): Promise<string> {
  const hash = createHash("sha256").update(seed.title).digest("hex");
  const at = new Date(Date.now() - seed.minutesAgo * 60_000).toISOString();
  const rows = await sql!`
    INSERT INTO articles (content_hash, title_signature, title, link, first_seen_at, source_name, source_category, source_tier, is_ai)
    VALUES (${hash}, ${hash}, ${seed.title}, ${`https://x.example/${hash}`}, ${at}::timestamptz, ${seed.source ?? "Wire"}, ${seed.category ?? "News"}, '1', ${seed.isAi})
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

/** A tracked entity named in each of the given articles. */
async function addNamedIn(name: string, articleIds: string[], type = "person", fame = "unknown"): Promise<string> {
  const [row] = await sql!`INSERT INTO entities (canonical_name, type, fame) VALUES (${name}, ${type}, ${fame}) RETURNING id`;
  for (const articleId of articleIds) {
    await sql!`INSERT INTO article_entities (article_id, entity_id) VALUES (${articleId}, ${row.id})`;
  }
  return String(row.id);
}

/** count World articles from one source, 1 to count minutes old. */
async function addWorldArticles(prefix: string, count: number): Promise<string[]> {
  const ids: string[] = [];
  for (let i = 1; i <= count; i++) ids.push(await addArticle({ title: `${prefix} ${i}`, isAi: false, minutesAgo: i }));
  return ids;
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

  it("counts Emerging mentions, anchors, sample titles and links from AI articles only in AI scope", async () => {
    const aiTitle = "Nova Quill joins the lab";
    const aiArticle = await addArticle({ title: aiTitle, isAi: true, minutesAgo: 30 });
    const world = await addWorldArticles("Nova Quill at the race", 3);
    await addNamedIn("Nova Quill", [aiArticle, ...world]);
    await addNamedIn("Atlas Corp", [aiArticle], "organization", "famous");
    await addNamedIn("Wide Corp", world, "organization", "famous");
    await addCandidate("Kepler Labs", aiArticle, aiTitle);
    await sql!`INSERT INTO candidate_articles (name_norm, article_id) SELECT 'kepler labs', unnest(${world}::bigint[])`;
    await sql!`UPDATE entity_candidates SET mention_count = 4, sample_titles = ARRAY['Nova Quill at the race 1', ${aiTitle}]`;
    const now = new Date();
    const item = async (ai: boolean, name: string) => {
      const found = (await loadEmerging(sql!, 7, now, ai)).items.find((i) => i.name === name);
      if (!found) throw new Error(`no Emerging item ${name}`);
      return { mentions: found.mentions, anchors: found.anchors.map((a) => a.name), titles: found.sampleTitles, links: found.links.length };
    };

    expect(await item(true, "Nova Quill")).toEqual({ mentions: 1, anchors: ["Atlas Corp"], titles: [aiTitle], links: 1 });
    expect(await item(false, "Nova Quill")).toMatchObject({ mentions: 4, anchors: ["Wide Corp", "Atlas Corp"] });
    expect(await item(true, "Kepler Labs")).toEqual({ mentions: 1, anchors: ["Atlas Corp"], titles: [aiTitle], links: 1 });
    expect(await item(false, "Kepler Labs")).toMatchObject({ mentions: 4, anchors: ["Atlas Corp", "Wide Corp"] });
  });

  it("builds the AI graph from AI mentions and AI co-occurrence only", async () => {
    const aiBoth = await addArticle({ title: "Ada and Bo build a model", isAi: true, minutesAgo: 30 });
    const aiCy = await addArticle({ title: "Cy trains a model", isAi: true, minutesAgo: 31 });
    const aiDi = await addArticle({ title: "Di trains a model", isAi: true, minutesAgo: 32 });
    const worldCyDi = await addWorldArticles("Cy and Di at the match", 5);
    const ada = await addNamedIn("Ada", [aiBoth]);
    const bo = await addNamedIn("Bo", [aiBoth]);
    const cy = await addNamedIn("Cy", [aiCy, ...worldCyDi]);
    const di = await addNamedIn("Di", [aiDi, ...worldCyDi]);
    for (const [a, b] of [[ada, bo], [cy, di]]) {
      await sql!`INSERT INTO entity_edges (entity_a, entity_b, first_seen_at, last_seen_at, article_count) VALUES (${a}, ${b}, now(), now(), 5)`;
    }
    const now = new Date();
    const graph = async (ai: boolean) => {
      const res = await loadGraph(sql!, now, ai);
      const name = new Map(res.nodes.map((n) => [n.id, n.name]));
      return {
        edges: res.edges.map((e) => `${name.get(e.a)}-${name.get(e.b)}:${e.articleCount}`).sort(),
        mentions: Object.fromEntries(res.nodes.map((n) => [n.name, n.mentions14d])),
      };
    };

    expect(await graph(true)).toEqual({ edges: ["Ada-Bo:1"], mentions: { Ada: 1, Bo: 1, Cy: 1, Di: 1 } });
    expect(await graph(false)).toEqual({ edges: ["Ada-Bo:5", "Cy-Di:5"], mentions: { Ada: 1, Bo: 1, Cy: 6, Di: 6 } });
  });

  it("counts Entities list rows and their sorts from AI articles only in AI scope", async () => {
    const aiOne = await addArticle({ title: "Ada ships a model", isAi: true, minutesAgo: 30, source: "Lab Blog" });
    const aiTwo = await addArticle({ title: "Bo ships a model", isAi: true, minutesAgo: 31 });
    const aiThree = await addArticle({ title: "Bo ships another model", isAi: true, minutesAgo: 32 });
    await addNamedIn("Ada", [aiOne, ...(await addWorldArticles("Ada at the match", 5))]);
    await addNamedIn("Bo", [aiTwo, aiThree]);
    const rows = async (ai: boolean, sort: string) =>
      (await searchEntities(sql!, { ai, sort })).entities.map((e) => [e.canonicalName, e.mentions7d, e.sources7d, e.growth.daily.reduce((x, y) => x + y, 0)]);

    expect(await rows(true, "mentions")).toEqual([["Bo", 2, 1, 2], ["Ada", 1, 1, 1]]);
    expect(await rows(true, "activity")).toEqual([["Bo", 2, 1, 2], ["Ada", 1, 1, 1]]);
    expect((await rows(false, "mentions")).map((r) => r[0])).toEqual(["Ada", "Bo"]);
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
