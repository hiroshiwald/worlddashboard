import { NextRequest, NextResponse } from "next/server";
import { getSql } from "@/lib/server/db";
import type { Sql, SqlRow } from "@/lib/server/db";
import type { FeedItem } from "@/lib/types";

export const dynamic = "force-dynamic";

const DEFAULT_DAYS = 7;
const MAX_DAYS = 30;
const MAX_ITEMS = 500;
const TITLE_EXACT_MAX_LEN = 500;
const TITLE_EXACT_RETENTION_DAYS = 30;

function parseDays(raw: string | null): number {
  const parsed = Number(raw);
  if (!raw || !Number.isFinite(parsed) || parsed <= 0) return DEFAULT_DAYS;
  return Math.min(Math.floor(parsed), MAX_DAYS);
}

function toIsoString(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  return new Date(value as string).toISOString();
}

function toFeedItem(row: SqlRow): FeedItem {
  return {
    id: String(row.id),
    title: String(row.title),
    link: String(row.link),
    published: toIsoString(row.published_at ?? row.first_seen_at),
    updatedAt: toIsoString(row.updated_at),
    clusterSize: Number(row.cluster_size),
    summary: row.summary != null ? String(row.summary) : "",
    sourceName: String(row.source_name),
    sourceCategory: String(row.source_category),
    sourceTier: String(row.source_tier),
    imageUrl: row.image_url != null ? String(row.image_url) : "",
    // NULL (not tagged yet) reads as false: the client's AI filter keeps true only.
    isAi: row.is_ai === true,
  };
}

// cluster_updates aggregates MAX(first_seen_at) over the WHOLE articles
// table grouped by COALESCE(dup_group_id, id) — a dup member's arrival
// counts toward its head's updatedAt even though the member itself is
// never served. Deliberately unfiltered by the days window: the window
// below still gates which heads are eligible, not which arrivals count
// toward a cluster's own updatedAt. The CTE text is duplicated in both
// branches below rather than shared as a variable: the `sql` tag binds
// every `${...}` interpolation as a query parameter, not raw SQL, so a
// fragment can't be spliced in that way (same reason the column list
// below is already duplicated instead of shared).
async function queryClusterHeads(
  sql: Sql,
  days: number,
  category: string | null,
): Promise<FeedItem[]> {
  const rows = category
    ? await sql`WITH cluster_updates AS (
        SELECT COALESCE(dup_group_id, id) AS cluster_id, MAX(first_seen_at) AS updated_at, COUNT(*)::int AS cluster_size
        FROM articles
        GROUP BY COALESCE(dup_group_id, id)
      )
        SELECT h.id, h.title, h.link, h.published_at, h.first_seen_at,
        h.source_name, h.source_category, h.source_tier, h.summary, h.image_url, h.is_ai,
        cu.updated_at, cu.cluster_size
        FROM articles h
        JOIN cluster_updates cu ON cu.cluster_id = h.id
        WHERE h.dup_group_id IS NULL
          AND h.first_seen_at >= now() - make_interval(days => ${days}::int)
          AND h.source_category = ${category}
        ORDER BY cu.updated_at DESC
        LIMIT ${MAX_ITEMS}`
    : await sql`WITH cluster_updates AS (
        SELECT COALESCE(dup_group_id, id) AS cluster_id, MAX(first_seen_at) AS updated_at, COUNT(*)::int AS cluster_size
        FROM articles
        GROUP BY COALESCE(dup_group_id, id)
      )
        SELECT h.id, h.title, h.link, h.published_at, h.first_seen_at,
        h.source_name, h.source_category, h.source_tier, h.summary, h.image_url, h.is_ai,
        cu.updated_at, cu.cluster_size
        FROM articles h
        JOIN cluster_updates cu ON cu.cluster_id = h.id
        WHERE h.dup_group_id IS NULL
          AND h.first_seen_at >= now() - make_interval(days => ${days}::int)
        ORDER BY cu.updated_at DESC
        LIMIT ${MAX_ITEMS}`;
  return rows.map(toFeedItem);
}

// Sample-title lookup (candidate triage's "linked sample titles"): resolves a
// verbatim article title to its link, newest match first, so a click can open
// the real source article in a new tab instead of a black box. Bounded to the
// same 30-day window sweepRetention already enforces, matched exactly (sample
// titles are stored verbatim) rather than fuzzily.
function isValidTitleExact(title: string): boolean {
  return title.trim().length > 0 && title.length <= TITLE_EXACT_MAX_LEN;
}

async function lookupArticleByExactTitle(sql: Sql, title: string): Promise<{ link: string } | null> {
  const rows = await sql`
    SELECT link FROM articles
    WHERE title = ${title}
      AND first_seen_at >= now() - make_interval(days => ${TITLE_EXACT_RETENTION_DAYS}::int)
    ORDER BY first_seen_at DESC
    LIMIT 1
  `;
  return rows[0] ? { link: String(rows[0].link) } : null;
}

export async function GET(req: NextRequest) {
  if (!process.env.DATABASE_URL) {
    return NextResponse.json({ error: "DATABASE_URL is not configured" }, { status: 503 });
  }

  const sql = getSql();
  const { searchParams } = new URL(req.url);
  const titleExact = searchParams.get("titleExact");
  if (titleExact !== null) {
    if (!isValidTitleExact(titleExact)) {
      return NextResponse.json({ error: "titleExact must be a non-empty string" }, { status: 400 });
    }
    const match = await lookupArticleByExactTitle(sql, titleExact);
    if (!match) return NextResponse.json({ error: "Article not found" }, { status: 404 });
    return NextResponse.json(match);
  }

  const summaryRows = await sql`SELECT COUNT(*)::int AS count, MAX(first_seen_at) AS last_ingest_at FROM articles`;
  const totalCount = Number(summaryRows[0]?.count ?? 0);
  if (totalCount === 0) {
    return NextResponse.json({ error: "No articles ingested yet" }, { status: 503 });
  }

  const days = parseDays(searchParams.get("days"));
  const category = searchParams.get("category");
  const items = await queryClusterHeads(sql, days, category);
  const lastIngestAtRaw = summaryRows[0]?.last_ingest_at;

  return NextResponse.json({
    items,
    lastIngestAt: lastIngestAtRaw ? toIsoString(lastIngestAtRaw) : null,
    count: items.length,
  });
}
