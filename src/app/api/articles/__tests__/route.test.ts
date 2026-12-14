import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";
import type { Sql, SqlRow } from "@/lib/server/db";

interface RecordedCall {
  query: string;
  values: unknown[];
}

let currentSql: Sql;

vi.mock("@/lib/server/db", () => ({
  getSql: () => currentSql,
}));

function makeMockSql(handler: (call: RecordedCall) => SqlRow[]) {
  const calls: RecordedCall[] = [];
  const sql = (async (strings: TemplateStringsArray, ...values: unknown[]) => {
    const call: RecordedCall = { query: strings.join(" ? "), values };
    calls.push(call);
    return handler(call);
  }) as Sql;
  return { sql, calls };
}

function getRequest(url: string): NextRequest {
  return new NextRequest(url);
}

const { GET } = await import("../route");

describe("GET /api/articles", () => {
  beforeEach(() => {
    process.env.DATABASE_URL = "postgres://fake";
  });
  afterEach(() => {
    delete process.env.DATABASE_URL;
  });

  it("returns 503 when DATABASE_URL is unset", async () => {
    delete process.env.DATABASE_URL;
    const res = await GET(getRequest("http://localhost/api/articles"));
    expect(res.status).toBe(503);
  });

  it("returns 503 when no articles have been ingested yet", async () => {
    const { sql } = makeMockSql((call) => {
      if (call.query.includes("last_ingest_at")) return [{ count: 0, last_ingest_at: null }];
      return [];
    });
    currentSql = sql;
    const res = await GET(getRequest("http://localhost/api/articles"));
    expect(res.status).toBe(503);
  });

  it("includes updatedAt and clusterSize on each item, sourced from the cluster_updates CTE", async () => {
    const now = new Date();
    const clusterUpdatedAt = new Date(now.getTime() - 60_000);
    const { sql, calls } = makeMockSql((call) => {
      if (call.query.includes("last_ingest_at")) return [{ count: 2, last_ingest_at: now }];
      if (call.query.includes("cluster_updates")) {
        return [
          {
            id: 1,
            title: "Head story",
            link: "https://a.example.com",
            published_at: now,
            first_seen_at: now,
            source_name: "Source A",
            source_category: "world",
            source_tier: "1",
            summary: "",
            image_url: "",
            updated_at: clusterUpdatedAt,
            cluster_size: 3,
          },
        ];
      }
      return [];
    });
    currentSql = sql;

    const res = await GET(getRequest("http://localhost/api/articles"));
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.items[0].updatedAt).toBe(clusterUpdatedAt.toISOString());
    expect(body.items[0].clusterSize).toBe(3);
    expect(calls.some((c) => c.query.includes("WITH cluster_updates"))).toBe(true);
    expect(calls.some((c) => c.query.includes("cluster_size"))).toBe(true);
  });

  it("returns isAi true only for is_ai TRUE rows (NULL and false read as false)", async () => {
    const now = new Date();
    const head = (id: number, isAi: boolean | null): SqlRow => ({
      id, title: `Story ${id}`, link: `https://a.example.com/${id}`, published_at: now, first_seen_at: now,
      source_name: "Source A", source_category: "world", source_tier: "1", summary: "", image_url: "",
      is_ai: isAi, updated_at: now, cluster_size: 1,
    });
    const { sql, calls } = makeMockSql((call) => {
      if (call.query.includes("last_ingest_at")) return [{ count: 3, last_ingest_at: now }];
      if (call.query.includes("cluster_updates")) return [head(1, true), head(2, false), head(3, null)];
      return [];
    });
    currentSql = sql;

    const body = await (await GET(getRequest("http://localhost/api/articles"))).json();

    expect(body.items.map((i: { isAi: boolean }) => i.isAi)).toEqual([true, false, false]);
    expect(calls.find((c) => c.query.includes("cluster_updates"))?.query).toContain("h.is_ai");
  });

  it("sorts by cu.updated_at DESC, not by publish time", async () => {
    const now = new Date();
    const { sql, calls } = makeMockSql((call) => {
      if (call.query.includes("last_ingest_at")) return [{ count: 1, last_ingest_at: now }];
      return [];
    });
    currentSql = sql;

    await GET(getRequest("http://localhost/api/articles"));

    const clusterCall = calls.find((c) => c.query.includes("cluster_updates"));
    expect(clusterCall?.query).toContain("ORDER BY cu.updated_at DESC");
    expect(clusterCall?.query).not.toContain("ORDER BY COALESCE(published_at, first_seen_at) DESC");
  });

  it("routes to the category-filtered branch and binds the category value when ?category= is present", async () => {
    const now = new Date();
    const { sql, calls } = makeMockSql((call) => {
      if (call.query.includes("last_ingest_at")) return [{ count: 1, last_ingest_at: now }];
      return [];
    });
    currentSql = sql;

    await GET(getRequest("http://localhost/api/articles?category=world"));

    const clusterCall = calls.find((c) => c.query.includes("cluster_updates") && c.query.includes("FROM articles h"));
    expect(clusterCall?.query).toContain("h.source_category");
    expect(clusterCall?.values).toContain("world");
  });
});

describe("GET /api/articles?titleExact=", () => {
  beforeEach(() => {
    process.env.DATABASE_URL = "postgres://fake";
  });
  afterEach(() => {
    delete process.env.DATABASE_URL;
  });

  it("returns 503 when DATABASE_URL is unset", async () => {
    delete process.env.DATABASE_URL;
    const res = await GET(getRequest("http://localhost/api/articles?titleExact=Some+Title"));
    expect(res.status).toBe(503);
  });

  it("returns 400 for a blank titleExact", async () => {
    const { sql } = makeMockSql(() => []);
    currentSql = sql;
    const res = await GET(getRequest("http://localhost/api/articles?titleExact=%20%20"));
    expect(res.status).toBe(400);
  });

  it("returns {link} for a hit, newest match first, scoped to the 30-day window", async () => {
    const { sql, calls } = makeMockSql((call) => {
      if (call.query.includes("FROM articles") && call.query.includes("WHERE title")) {
        expect(call.values).toContain("Some Title");
        expect(call.values).toContain(30);
        return [{ link: "https://example.com/article" }];
      }
      return [];
    });
    currentSql = sql;

    const res = await GET(getRequest("http://localhost/api/articles?titleExact=Some+Title"));
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body).toEqual({ link: "https://example.com/article" });
    expect(calls.some((c) => c.query.includes("ORDER BY first_seen_at DESC"))).toBe(true);
    expect(calls.some((c) => c.query.includes("last_ingest_at"))).toBe(false);
  });

  it("returns 404 when no article matches the title within the retention window", async () => {
    const { sql } = makeMockSql(() => []);
    currentSql = sql;

    const res = await GET(getRequest("http://localhost/api/articles?titleExact=No+Such+Title"));
    const body = await res.json();

    expect(res.status).toBe(404);
    expect(body.error).toBeTruthy();
  });
});
