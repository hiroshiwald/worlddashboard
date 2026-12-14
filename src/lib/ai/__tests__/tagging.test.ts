import { describe, it, expect } from "vitest";
import { loadAiTaggingStatus, tagUntaggedArticles } from "@/lib/ai/tagging";
import type { Sql, SqlRow } from "@/lib/server/db";

interface Call {
  query: string;
  values: unknown[];
}

function mockSql(handler: (call: Call) => SqlRow[]) {
  const calls: Call[] = [];
  const sql = (async (strings: TemplateStringsArray, ...values: unknown[]) => {
    const call = { query: strings.join("?"), values };
    calls.push(call);
    return handler(call);
  }) as Sql;
  return { sql, calls };
}

const NOW = new Date("2026-12-14T10:00:00Z");

describe("tagUntaggedArticles", () => {
  it("records the start time once, then tags the batch with the term function", async () => {
    const rows = [
      { id: "9", title: "OpenAI ships a model", summary: null, source_category: "News" },
      { id: "8", title: "Weekly roundup", summary: "notes", source_category: "AI" },
      { id: "7", title: "Rain expected", summary: "", source_category: "News" },
    ];
    const { sql, calls } = mockSql((call) => (call.query.includes("SELECT id") ? rows : []));

    expect(await tagUntaggedArticles(sql, NOW, 3)).toBe(3);

    expect(calls[0].query).toContain("ON CONFLICT (key) DO NOTHING");
    expect(calls[0].values).toEqual(["ai_tagging_started_at", NOW.getTime()]);
    expect(calls[1].query).toContain("WHERE is_ai IS NULL ORDER BY id DESC LIMIT");
    expect(calls[1].values).toEqual([3]);
    expect(calls[2].query).toContain("articles.is_ai IS NULL");
    expect(calls[2].values).toEqual([["9", "8", "7"], [true, true, false]]);
  });

  it("sends no UPDATE when nothing is left to tag", async () => {
    const { sql, calls } = mockSql(() => []);
    expect(await tagUntaggedArticles(sql, NOW)).toBe(0);
    expect(calls).toHaveLength(2);
  });
});

describe("loadAiTaggingStatus", () => {
  it("returns the start time as ISO and the untagged count", async () => {
    const { sql } = mockSql(() => [{ started_ms: NOW.getTime(), untagged: 12 }]);
    expect(await loadAiTaggingStatus(sql)).toEqual({ startedAt: "2026-12-14T10:00:00.000Z", untagged: 12 });
  });

  it("returns null before the first run", async () => {
    const { sql } = mockSql(() => [{ started_ms: null, untagged: 0 }]);
    expect(await loadAiTaggingStatus(sql)).toEqual({ startedAt: null, untagged: 0 });
  });

  it("throws on a stored value that is not a number", async () => {
    const { sql } = mockSql(() => [{ started_ms: "soon", untagged: 0 }]);
    await expect(loadAiTaggingStatus(sql)).rejects.toThrow(/ai_tagging_started_at/);
  });
});
