import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { Pool } from "pg";
import { makePgSql, freshSchema } from "../helpers/pg-sql";
import { fillPageExcerpts } from "../../page-excerpt";
import type { Sql } from "../../db";

// Which rows get a post opening, on real Postgres, with the network stubbed.
const TEST_SCHEMA = "wd_test_page_excerpt";
const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const pool = TEST_DATABASE_URL
  ? new Pool({ connectionString: TEST_DATABASE_URL, options: `-c search_path=${TEST_SCHEMA}` })
  : null;
const sql: Sql | null = pool ? makePgSql(pool) : null;

let seq = 0;

interface Row { source: string; link: string; summary?: string; processed?: boolean; hoursOld?: number }

async function insertArticle(row: Row): Promise<number> {
  seq += 1;
  const [inserted] = await sql!`
    INSERT INTO articles (content_hash, title_signature, title, link, summary, published_at, source_name, source_category, source_tier, first_seen_at, entities_processed_at)
    VALUES (${`h${seq}`}, ${`s${seq}`}, ${`Post ${seq}`}, ${row.link}, ${row.summary ?? ""}, now(), ${row.source}, 'AI', '1',
            now() - make_interval(hours => ${row.hoursOld ?? 0}::int), ${row.processed ? new Date() : null})
    RETURNING id`;
  return Number(inserted.id);
}

async function excerptOf(id: number): Promise<string | null> {
  const [row] = await sql!`SELECT page_excerpt FROM articles WHERE id = ${id}`;
  return row.page_excerpt === null ? null : String(row.page_excerpt);
}

const PAGE = `<meta property="og:description" content="A Blog post by IBM Research on Hugging Face"><p>We present RAD-TFM, a tabular foundation model trained on adaptive synthetic data.</p>`;

describe.skipIf(!TEST_DATABASE_URL)("fillPageExcerpts (real Postgres)", () => {
  const ids: Record<string, number> = {};
  const fetchMock = vi.fn(async (url: string) => {
    if (url.includes("broken")) return new Response("gone", { status: 404 });
    return new Response(PAGE, { status: 200 });
  });

  beforeAll(async () => {
    await freshSchema(pool!, TEST_SCHEMA);
    ids.guest = await insertArticle({ source: "Hugging Face Blog", link: "https://huggingface.co/blog/ibm-research/rad-tfm" });
    ids.broken = await insertArticle({ source: "Google DeepMind Blog", link: "https://deepmind.google/blog/broken/" });
    ids.offSite = await insertArticle({ source: "Hugging Face Blog", link: "https://evil.example/post" });
    ids.withSummary = await insertArticle({ source: "OpenAI News", link: "https://openai.com/index/a", summary: "OpenAI launches Skydive." });
    ids.processed = await insertArticle({ source: "Hugging Face Blog", link: "https://huggingface.co/blog/old", processed: true });
    ids.tooOld = await insertArticle({ source: "Hugging Face Blog", link: "https://huggingface.co/blog/older", hoursOld: 7 });
    ids.news = await insertArticle({ source: "ZDNet", link: "https://www.zdnet.com/a" });
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    await pool?.end();
  });

  it("reads unread first-party posts with no summary, and marks the failures as tried", async () => {
    expect(await fillPageExcerpts(sql!)).toEqual({ read: 1, failed: 2 });
    expect(await excerptOf(ids.guest)).toBe("A Blog post by IBM Research on Hugging Face We present RAD-TFM, a tabular foundation model trained on adaptive synthetic data.");
    expect(await excerptOf(ids.broken)).toBe("");
    expect(await excerptOf(ids.offSite)).toBe("");
    expect(fetchMock.mock.calls.map((c) => c[0]).sort()).toEqual(["https://deepmind.google/blog/broken/", "https://huggingface.co/blog/ibm-research/rad-tfm"]);
  });

  it("leaves posts with a summary, read posts, old posts and news outlets alone", async () => {
    for (const key of ["withSummary", "processed", "tooOld", "news"]) expect(await excerptOf(ids[key])).toBeNull();
  });

  it("does not fetch a post again", async () => {
    fetchMock.mockClear();
    expect(await fillPageExcerpts(sql!)).toEqual({ read: 0, failed: 0 });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
