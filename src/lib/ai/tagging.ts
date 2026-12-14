import type { Sql } from "../server/db";
import { isAiArticle } from "./is-ai";

// Tags stored articles whose is_ai is still NULL (migration 016): articles
// that arrived before the column existed, and every article after the term
// list changed and the owner set the column back to NULL.

/** Rows tagged per ingest run: two queries, well under a second. About 30,000
 * stored articles (30 days) tag themselves in about 15 runs. */
export const TAG_BATCH_SIZE = 2000;
const STARTED_KEY = "ai_tagging_started_at";

export interface AiTaggingStatus {
  /** When the first ingest run with AI tagging ran; null before it. */
  startedAt: string | null;
  /** Stored articles not tagged yet. */
  untagged: number;
}

/** Records the first run's time once (epoch ms, like activity_paused_since). */
async function markTaggingStarted(sql: Sql, now: Date): Promise<void> {
  await sql`
    INSERT INTO settings (key, value) VALUES (${STARTED_KEY}, to_jsonb(${now.getTime()}::numeric))
    ON CONFLICT (key) DO NOTHING
  `;
}

/** Tags up to `limit` untagged articles, newest first, so the days a reader
 * sees first are tagged first. Returns the number of rows tagged. */
export async function tagUntaggedArticles(sql: Sql, now: Date, limit: number = TAG_BATCH_SIZE): Promise<number> {
  await markTaggingStarted(sql, now);
  const rows = await sql`
    SELECT id, title, summary, source_category FROM articles
    WHERE is_ai IS NULL ORDER BY id DESC LIMIT ${limit}
  `;
  if (rows.length === 0) return 0;
  const ids = rows.map((row) => String(row.id));
  const flags = rows.map((row) =>
    isAiArticle({
      sourceCategory: String(row.source_category),
      title: String(row.title),
      summary: row.summary == null ? null : String(row.summary),
    }),
  );
  await sql`
    UPDATE articles SET is_ai = tagged.is_ai
    FROM UNNEST(${ids}::bigint[], ${flags}::boolean[]) AS tagged(id, is_ai)
    WHERE articles.id = tagged.id AND articles.is_ai IS NULL
  `;
  return rows.length;
}

function toStartedAt(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const ms = Number(value);
  if (!Number.isFinite(ms)) throw new Error(`ai tagging: bad ${STARTED_KEY} value ${String(value)}`);
  return new Date(ms).toISOString();
}

/** For the AI empty states: when tagging started and how much is left. */
export async function loadAiTaggingStatus(sql: Sql): Promise<AiTaggingStatus> {
  const rows = await sql`
    SELECT (SELECT value FROM settings WHERE key = ${STARTED_KEY}) AS started_ms,
           (SELECT COUNT(*)::int FROM articles WHERE is_ai IS NULL) AS untagged
  `;
  return { startedAt: toStartedAt(rows[0].started_ms), untagged: Number(rows[0].untagged) };
}
