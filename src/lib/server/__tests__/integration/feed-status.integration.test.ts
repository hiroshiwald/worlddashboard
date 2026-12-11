import { describe, it, expect, beforeEach, afterAll } from "vitest";
import { createHash, randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { Pool } from "pg";
import { loadFeedStatus, markRead, recordFeedChecks } from "../../feed-status";
import { makePgSql, freshSchema, splitStatements, MIGRATIONS_DIR } from "../helpers/pg-sql";
import type { Sql } from "../../db";
import type { FeedDiagnostic } from "../../../types";

const TEST_SCHEMA = "wd_test_feed_status";
const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const pool = TEST_DATABASE_URL
  ? new Pool({ connectionString: TEST_DATABASE_URL, options: `-c search_path=${TEST_SCHEMA}` })
  : null;
const sql: Sql | null = pool ? makePgSql(pool) : null;

function diag(sourceName: string, failedWith?: string): FeedDiagnostic {
  const base = { sourceName, sourceUrl: `https://${sourceName}.example/rss`, durationMs: 5 };
  if (failedWith === undefined) return { ...base, phase: "direct" };
  return { ...base, phase: "failed", error: failedWith };
}

// content_hash and title_signature are short hashes in production, as here.
async function addArticle(source: string, link: string, firstSeenAt: string): Promise<void> {
  const hash = createHash("sha256").update(link).digest("hex");
  await sql!`
    INSERT INTO articles (content_hash, title_signature, title, link, first_seen_at, source_name, source_category, source_tier)
    VALUES (${hash}, ${hash}, 'Title', ${link}, ${firstSeenAt}::timestamptz, ${source}, 'News', '1')
  `;
}

describe.skipIf(!TEST_DATABASE_URL)("feed status (real Postgres)", () => {
  beforeEach(async () => {
    await freshSchema(pool!, TEST_SCHEMA);
  });

  afterAll(async () => {
    await pool?.end();
  });

  it("adds each run to the feed's day row and keeps the last success and error", async () => {
    await recordFeedChecks(sql!, [diag("a"), diag("b", "HTTP 403")], new Date("2026-12-11T10:07:00Z"));
    await recordFeedChecks(sql!, [diag("a", "Request timed out"), diag("b")], new Date("2026-12-11T10:37:00Z"));
    const rows = await sql!`SELECT source_name, to_char(day, 'YYYY-MM-DD') AS day, checks, failures, last_checked_at, last_ok_at, last_error FROM feed_checks_daily ORDER BY source_name`;
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ source_name: "a", day: "2026-12-11", checks: 2, failures: 1, last_error: "Request timed out" });
    expect((rows[0].last_ok_at as Date).toISOString()).toBe("2026-12-11T10:07:00.000Z");
    expect(rows[1]).toMatchObject({ source_name: "b", checks: 2, failures: 1, last_error: "HTTP 403" });
    expect((rows[1].last_ok_at as Date).toISOString()).toBe("2026-12-11T10:37:00.000Z");
  });

  it("starts a new row on a new UTC day and deletes rows older than 30 days", async () => {
    await recordFeedChecks(sql!, [diag("a")], new Date("2026-11-10T23:59:00Z"));
    await recordFeedChecks(sql!, [diag("a")], new Date("2026-11-11T00:01:00Z"));
    expect(await sql!`SELECT day FROM feed_checks_daily`).toHaveLength(2);
    await recordFeedChecks(sql!, [], new Date("2026-12-11T00:00:00Z"));
    const days = await sql!`SELECT to_char(day, 'YYYY-MM-DD') AS day FROM feed_checks_daily`;
    expect(days).toEqual([{ day: "2026-11-11" }]);
  });

  it("marks each article with the link once, and no article for another link", async () => {
    await addArticle("a", "https://a.example/1", "2026-12-11T09:00:00Z");
    expect(await markRead(sql!, "https://a.example/1", new Date("2026-12-11T11:00:00Z"))).toBe(1);
    expect(await markRead(sql!, "https://a.example/1", new Date("2026-12-11T12:00:00Z"))).toBe(0);
    expect(await markRead(sql!, "https://en.wikipedia.org/wiki/X", new Date())).toBe(0);
    const [row] = await sql!`SELECT read_at FROM articles`;
    expect((row.read_at as Date).toISOString()).toBe("2026-12-11T11:00:00.000Z");
  });

  it("reports arrivals, reads and fetch state per feed", async () => {
    const now = new Date("2026-12-11T12:00:00Z");
    await addArticle("a", "https://a.example/new", "2026-12-11T11:00:00Z");
    await addArticle("a", "https://a.example/old", "2026-11-20T11:00:00Z");
    await addArticle("a", "https://a.example/gone", "2026-11-01T11:00:00Z"); // older than 30 days
    await markRead(sql!, "https://a.example/new", now);
    await recordFeedChecks(sql!, [diag("a"), diag("b", "HTTP 404")], new Date("2026-12-10T12:00:00Z"));
    await recordFeedChecks(sql!, [diag("a"), diag("b", "HTTP 404")], new Date("2026-12-11T11:37:00Z"));
    const feeds = [{ name: "a", category: "News", url: "u" }, { name: "b", category: "News", url: "v" }];
    const report = await loadFeedStatus(sql!, feeds, now);
    expect(report.lastRunAt).toBe("2026-12-11T11:37:00.000Z");
    const [a, b] = report.feeds;
    expect(a).toMatchObject({ state: "ok", in7d: 1, in30d: 2, read30d: 1, lastArrivalAt: "2026-12-11T11:00:00.000Z" });
    expect(a.days.at(-1)).toEqual({ day: "2026-12-11", arrived: 1, checks: 1, failures: 0 });
    expect(b).toMatchObject({ state: "broken", in30d: 0, lastOkAt: null, lastError: "HTTP 404" });
  });

  it("stores and marks an article with a link longer than a btree index row allows", async () => {
    // Random characters: Postgres compresses a repeated text below the btree limit.
    const link = `https://a.example/${randomBytes(1600).toString("hex")}`;
    await addArticle("a", link, "2026-12-11T09:00:00Z");
    expect(await markRead(sql!, link, new Date("2026-12-11T11:00:00Z"))).toBe(1);
  });

  it("migration 014 removes the btree link index of its earlier draft", async () => {
    await pool!.query("CREATE INDEX articles_link_idx ON articles (link)");
    const text = await readFile(path.join(MIGRATIONS_DIR, "014_feed_status.sql"), "utf8");
    for (const statement of splitStatements(text)) await pool!.query(statement);
    await addArticle("a", `https://a.example/${randomBytes(1600).toString("hex")}`, "2026-12-11T09:00:00Z");
  });

  it("migration 014 runs again without error", async () => {
    const text = await readFile(path.join(MIGRATIONS_DIR, "014_feed_status.sql"), "utf8");
    for (const statement of splitStatements(text)) await pool!.query(statement);
    await recordFeedChecks(sql!, [diag("a")], new Date());
    expect(await sql!`SELECT checks FROM feed_checks_daily`).toEqual([{ checks: 1 }]);
  });
});
