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

function postRequest(body: unknown): NextRequest {
  return new NextRequest("http://localhost/api/candidates", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

const { GET, POST } = await import("../route");

describe("GET /api/candidates", () => {
  const originalDbUrl = process.env.DATABASE_URL;
  beforeEach(() => {
    process.env.DATABASE_URL = "postgres://fake";
  });
  afterEach(() => {
    process.env.DATABASE_URL = originalDbUrl;
  });

  it("returns 503 when DATABASE_URL is unset", async () => {
    delete process.env.DATABASE_URL;
    const res = await GET();
    expect(res.status).toBe(503);
  });

  it("filters on distinct-source, distinct-day, and 14-day recency thresholds", async () => {
    const { sql, calls } = makeMockSql(() => []);
    currentSql = sql;
    await GET();

    expect(calls[0].query).toContain("array_length(source_names, 1) >= 3");
    expect(calls[0].query).toContain("day_count >= 2");
    expect(calls[0].query).toContain("14 days");
    expect(calls[0].query).toContain("ORDER BY array_length(source_names, 1) DESC");
  });

  it("shapes rows into camelCase candidate JSON with a derived sourceCount", async () => {
    const { sql } = makeMockSql(() => [
      {
        name_norm: "kestrel basin",
        display_name: "Kestrel Basin",
        type_hint: "region",
        first_seen_at: "2026-07-01T00:00:00Z",
        last_seen_at: "2026-07-10T00:00:00Z",
        mention_count: 12,
        source_names: ["A", "B", "C"],
        day_count: 3,
        sample_titles: ["Title 1"],
        contexts: ["former IRGC commander"],
        co_entities: ["Iran"],
      },
    ]);
    currentSql = sql;
    const res = await GET();
    const body = await res.json();

    expect(body.candidates).toHaveLength(1);
    expect(body.candidates[0]).toMatchObject({
      nameNorm: "kestrel basin",
      displayName: "Kestrel Basin",
      typeHint: "region",
      mentionCount: 12,
      sourceCount: 3,
      dayCount: 3,
      sampleTitles: ["Title 1"],
      contexts: ["former IRGC commander"],
      coEntities: ["Iran"],
    });
  });

  it("defaults contexts/coEntities to empty arrays when the columns are absent", async () => {
    const { sql } = makeMockSql(() => [
      {
        name_norm: "kestrel basin", display_name: "Kestrel Basin", type_hint: "region",
        first_seen_at: "2026-07-01T00:00:00Z", last_seen_at: "2026-07-10T00:00:00Z",
        mention_count: 1, source_names: ["A"], day_count: 1, sample_titles: [],
      },
    ]);
    currentSql = sql;
    const res = await GET();
    const body = await res.json();
    expect(body.candidates[0].contexts).toEqual([]);
    expect(body.candidates[0].coEntities).toEqual([]);
  });
});

// A clean "no Wikidata match" response — the safe default for every accept
// test below that isn't specifically about the inline fame check itself.
// This sandbox has no internet egress, so without a stub every accept path
// would otherwise attempt (and fail) a real network call — see the
// dedicated "inline fame check" tests for stubs that exercise the fame
// write itself.
function noMatchFetch() {
  return vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ search: [] }) });
}

describe("POST /api/candidates", () => {
  beforeEach(() => {
    process.env.DATABASE_URL = "postgres://fake";
    vi.stubGlobal("fetch", noMatchFetch());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const candidateRow = {
    name_norm: "kestrel basin", display_name: "Kestrel Basin", type_hint: "region",
    first_seen_at: "2026-07-01T00:00:00Z", last_seen_at: "2026-07-10T00:00:00Z",
  };

  function handler(entityRows: { insert: SqlRow[]; existing: SqlRow[] }) {
    return (call: RecordedCall): SqlRow[] => {
      if (call.query.includes("SELECT name_norm, display_name, type_hint")) return [candidateRow];
      if (call.query.includes("INSERT INTO entities")) return entityRows.insert;
      if (call.query.includes("SELECT id FROM entities WHERE canonical_name")) return entityRows.existing;
      if (call.query.includes("SELECT merged_into FROM entities")) return [{ merged_into: null }];
      return [];
    };
  }

  it("400s on an unknown level, a missing level or an old action body", async () => {
    for (const body of [
      { nameNorm: "kestrel basin", attention: "tracked" },
      { nameNorm: "kestrel basin" },
      { nameNorm: "kestrel basin", action: "accept", type: "region" },
    ]) {
      expect((await POST(postRequest(body))).status).toBe(400);
    }
  });

  it("400s on an empty nameNorm and on invalid JSON", async () => {
    expect((await POST(postRequest({ nameNorm: "", attention: "watch" }))).status).toBe(400);
    const bad = new NextRequest("http://localhost/api/candidates", { method: "POST", body: "not json" });
    expect((await POST(bad)).status).toBe(400);
  });

  it("404s when the candidate doesn't exist", async () => {
    currentSql = makeMockSql(() => []).sql;
    const res = await POST(postRequest({ nameNorm: "missing", attention: "ignore" }));
    expect(res.status).toBe(404);
  });

  it("inserts the entity with the candidate's type_hint and seen times, and returns its id", async () => {
    const { sql, calls } = makeMockSql(handler({ insert: [{ id: "55" }], existing: [] }));
    currentSql = sql;
    const res = await POST(postRequest({ nameNorm: "kestrel basin", attention: "watch" }));

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ id: 55 });
    const insert = calls.find((c) => c.query.includes("INSERT INTO entities"));
    expect(insert!.values).toEqual(["Kestrel Basin", "region", "2026-07-01T00:00:00Z", "2026-07-10T00:00:00Z"]);
    const level = calls.find((c) => c.query.includes("attention ="));
    expect(level!.values.slice(0, 3)).toEqual(["watch", "tracked", true]);
    expect(calls.some((c) => c.query.includes("INSERT INTO article_entities"))).toBe(true);
    expect(calls.some((c) => c.query.includes("DELETE FROM entity_candidates"))).toBe(true);
  });

  it("accepts a null level, which gives an entity id with no level", async () => {
    const { sql, calls } = makeMockSql(handler({ insert: [{ id: "55" }], existing: [] }));
    currentSql = sql;
    const res = await POST(postRequest({ nameNorm: "kestrel basin", attention: null }));
    expect(await res.json()).toEqual({ id: 55 });
    expect(calls.find((c) => c.query.includes("attention ="))!.values.slice(0, 3)).toEqual([null, "tracked", false]);
  });

  it("sets the level on the entity that already has the name", async () => {
    const { sql, calls } = makeMockSql(handler({ insert: [], existing: [{ id: "42" }] }));
    currentSql = sql;
    const res = await POST(postRequest({ nameNorm: "kestrel basin", attention: "ignore" }));
    expect(await res.json()).toEqual({ id: 42 });
    const level = calls.find((c) => c.query.includes("attention ="));
    expect(level!.values.slice(0, 3)).toEqual(["ignore", "dismissed", false]);
    expect(level!.values).toContain(42);
  });

  it("409s only when the insert conflicts and no entity has the name", async () => {
    const { sql, calls } = makeMockSql(handler({ insert: [], existing: [] }));
    currentSql = sql;
    const res = await POST(postRequest({ nameNorm: "kestrel basin", attention: "watch" }));
    expect(res.status).toBe(409);
    expect(calls.some((c) => c.query.includes("DELETE FROM entity_candidates"))).toBe(false);
  });

  describe("inline fame check", () => {
    it("runs on a new entity and writes the verdict", async () => {
      const { sql, calls } = makeMockSql(handler({ insert: [{ id: "55" }], existing: [] }));
      currentSql = sql;
      await POST(postRequest({ nameNorm: "kestrel basin", attention: "watch" }));
      const fameUpdate = calls.find((c) => c.query.includes("UPDATE entities") && c.query.includes("fame ="));
      expect(fameUpdate!.values).toContain("not_famous");
      expect(fameUpdate!.values).toContain(55);
    });

    it("does not run on Ignore or on an existing entity", async () => {
      for (const [rows, attention] of [
        [{ insert: [{ id: "55" }], existing: [] }, "ignore"],
        [{ insert: [], existing: [{ id: "42" }] }, "watch"],
      ] as const) {
        const { sql, calls } = makeMockSql(handler({ insert: [...rows.insert], existing: [...rows.existing] }));
        currentSql = sql;
        await POST(postRequest({ nameNorm: "kestrel basin", attention }));
        expect(calls.some((c) => c.query.includes("fame_checked_at"))).toBe(false);
      }
    });

    it("a failed lookup still returns the id", async () => {
      vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("network down")));
      const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
      currentSql = makeMockSql(handler({ insert: [{ id: "56" }], existing: [] })).sql;
      const res = await POST(postRequest({ nameNorm: "kestrel basin", attention: "priority" }));
      expect(await res.json()).toEqual({ id: 56 });
      consoleError.mockRestore();
    });
  });
});
