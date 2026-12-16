import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  processNewArticles,
  rollupHourlyMentions,
  rollupEntityEdges,
  rollupRelations,
  rollupCandidate,
  buildRegistryIndex,
  dedupeMentions,
  chunkArticles,
  countableMentions,
  renameRelations,
} from "../entity-ingest";
import { isLlmConfigured, submitBatch, pollBatch, fetchBatchResults } from "../llm-extract";
import type { Sql, SqlRow } from "../db";

// Only the "POISON" title throws; every other title delegates to the real
// extractCandidates, so this mock doesn't change behavior for other tests —
// it just gives the per-article resilience test a deterministic trigger.
vi.mock("../extract-v2", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../extract-v2")>();
  return {
    ...actual,
    extractCandidates: (title: string, summary: string) => {
      if (title.includes("POISON")) throw new Error("simulated extraction failure");
      if (title.includes("WIKIHIT")) return [{ display: "HII", norm: "hii", typeHint: "organization", layer: "llm", wiki: "Huntington Ingalls Industries" }];
      return actual.extractCandidates(title, summary);
    },
  };
});

// Defaults every test in this file to the pre-LLM heuristic path (matching
// this suite's original behavior, since it never sets ANTHROPIC_API_KEY);
// blocks below override isLlmConfigured per test.
vi.mock("../llm-extract", () => ({
  isLlmConfigured: vi.fn(() => false),
  submitBatch: vi.fn(),
  pollBatch: vi.fn(),
  fetchBatchResults: vi.fn(),
  recordBatchUsage: vi.fn(),
  currentUtcMonth: vi.fn(() => "2026-07"),
  MAX_BATCH_SIZE: 25,
  getLlmMonthStats: vi.fn(async () => ({ month: "2026-07", inputTokens: 0, outputTokens: 0, batchInputTokens: 0, batchOutputTokens: 0, calls: 0, costUsd: 0 })),
}));

interface RecordedCall {
  query: string;
  values: unknown[];
}

function makeMockSql(handler: (call: RecordedCall) => SqlRow[]) {
  const calls: RecordedCall[] = [];
  const sql = (async (strings: TemplateStringsArray, ...values: unknown[]) => {
    const call: RecordedCall = { query: strings.join(" ? "), values };
    calls.push(call);
    if (call.query.includes("remaining_heads")) return [{ remaining_heads: 0 }];
    return handler(call);
  }) as Sql;
  return { sql, calls };
}

function findCall(calls: RecordedCall[], marker: string): RecordedCall | undefined {
  return calls.find((c) => c.query.includes(marker));
}

// Every mocked-sql test in this file needs to answer "is there a pending
// batch row?" (there isn't, by default) before it reaches the heads query —
// this handler composes that in front of a test's own per-query routing.
function withNoPendingBatch(handler: (call: RecordedCall) => SqlRow[]): (call: RecordedCall) => SqlRow[] {
  return (call) => {
    if (call.query.includes("FROM llm_batches")) return [];
    return handler(call);
  };
}

describe("selectUnprocessedHeads (via processNewArticles)", () => {
  it("scopes cluster heads by the entities_processed_at marker, not NOT EXISTS", async () => {
    const { sql, calls } = makeMockSql(withNoPendingBatch(() => []));
    await processNewArticles(sql);

    const headsCall = findCall(calls, "FROM articles a")!;
    expect(headsCall.query).toContain("a.entities_processed_at IS NULL");
    expect(headsCall.query).not.toContain("NOT EXISTS");
    expect(headsCall.query).not.toContain("article_entities");
    expect(headsCall.query).toContain("a.dup_group_id IS NULL");
  });

  it("orders the entity registry by id ascending for deterministic alias resolution", async () => {
    const headRow = {
      id: "1", title: "Test", summary: "", published_at: "2026-07-15T09:00:00Z",
      first_seen_at: "2026-07-15T09:00:00Z", source_name: "Source A",
    };
    const { sql, calls } = makeMockSql(withNoPendingBatch((call) => {
      if (call.query.includes("FROM articles a")) return [headRow];
      return [];
    }));
    await processNewArticles(sql);

    const registryCall = calls.find((c) => c.query.includes("SELECT id, canonical_name, type, aliases"));
    expect(registryCall!.query).toContain("ORDER BY id ASC");
  });

  it("returns zero stats and issues only the pending-batch check and heads query when nothing is unprocessed", async () => {
    const { sql, calls } = makeMockSql(withNoPendingBatch(() => []));
    const stats = await processNewArticles(sql);

    expect(stats).toEqual({
      articlesProcessed: 0,
      mentionsWritten: 0,
      newEntities: 0,
      candidatesTouched: 0,
      llm: {
        used: false, articles: 0, monthCostUsd: 0,
        batch: { submittedArticles: 0, retrievedArticles: 0, pendingAgeMinutes: null },
        failureReasons: {},
      },
      entities: { autoAccepted: 0, trackedViaMaker: 0 },
      relations: { written: 0 },
      backfill: { submitted: 0, remaining: 0 },
    });
    expect(calls).toHaveLength(3); // llm_batches check, heads query, backfill remaining count
  });
});

describe("rollupHourlyMentions", () => {
  it("aggregates mentions, distinct sources, and sentiment per entity+hour bucket", () => {
    const rows = rollupHourlyMentions([
      { articleId: 1, entityId: 10, effectiveAt: new Date("2026-07-15T09:12:00Z"), arrivalAt: new Date("2026-07-15T09:12:00Z"), sourceName: "A", sentiment: 0.5 },
      { articleId: 2, entityId: 10, effectiveAt: new Date("2026-07-15T09:47:00Z"), arrivalAt: new Date("2026-07-15T09:47:00Z"), sourceName: "B", sentiment: -0.5 },
      { articleId: 3, entityId: 10, effectiveAt: new Date("2026-07-15T09:59:00Z"), arrivalAt: new Date("2026-07-15T09:59:00Z"), sourceName: "A", sentiment: 1 },
      { articleId: 4, entityId: 20, effectiveAt: new Date("2026-07-15T10:05:00Z"), arrivalAt: new Date("2026-07-15T10:05:00Z"), sourceName: "C", sentiment: 0 },
    ]);

    const bucket10 = rows.find((r) => r.entityId === 10);
    expect(bucket10).toEqual({
      entityId: 10,
      bucket: "2026-07-15T09:00:00.000Z",
      mentions: 3,
      sourceCount: 2,
      sentimentSum: 1,
    });

    const bucket20 = rows.find((r) => r.entityId === 20);
    expect(bucket20).toEqual({
      entityId: 20,
      bucket: "2026-07-15T10:00:00.000Z",
      mentions: 1,
      sourceCount: 1,
      sentimentSum: 0,
    });
  });

  it("buckets on effectiveAt (publish date), ignoring arrivalAt entirely", () => {
    const rows = rollupHourlyMentions([
      { articleId: 1, entityId: 10, effectiveAt: new Date("2026-07-08T09:00:00Z"), arrivalAt: new Date("2026-07-15T18:00:00Z"), sourceName: "A", sentiment: 0 },
    ]);
    expect(rows).toEqual([{ entityId: 10, bucket: "2026-07-08T09:00:00.000Z", mentions: 1, sourceCount: 1, sentimentSum: 0 }]);
  });
});

describe("dedupeMentions", () => {
  it("collapses two mentions of the same entity from the same article into one", () => {
    const mentions = [
      { articleId: 1, entityId: 10, effectiveAt: new Date("2026-07-15T09:00:00Z"), arrivalAt: new Date("2026-07-15T09:00:00Z"), sourceName: "A", sentiment: 0.5 },
      { articleId: 1, entityId: 10, effectiveAt: new Date("2026-07-15T09:00:00Z"), arrivalAt: new Date("2026-07-15T09:00:00Z"), sourceName: "A", sentiment: 0.5 },
    ];
    expect(dedupeMentions(mentions)).toEqual([mentions[0]]);
  });

  it("keeps mentions of different entities, or the same entity from different articles", () => {
    const mentions = [
      { articleId: 1, entityId: 10, effectiveAt: new Date("2026-07-15T09:00:00Z"), arrivalAt: new Date("2026-07-15T09:00:00Z"), sourceName: "A", sentiment: 0 },
      { articleId: 1, entityId: 20, effectiveAt: new Date("2026-07-15T09:00:00Z"), arrivalAt: new Date("2026-07-15T09:00:00Z"), sourceName: "A", sentiment: 0 },
      { articleId: 2, entityId: 10, effectiveAt: new Date("2026-07-15T10:00:00Z"), arrivalAt: new Date("2026-07-15T10:00:00Z"), sourceName: "B", sentiment: 0 },
    ];
    expect(dedupeMentions(mentions)).toHaveLength(3);
  });
});

describe("rollupEntityEdges", () => {
  it("orders every pair entityA < entityB regardless of mention order", () => {
    const rows = rollupEntityEdges([
      { articleId: 1, entityId: 30, effectiveAt: new Date("2026-07-15T09:00:00Z"), arrivalAt: new Date("2026-07-15T09:00:00Z"), sourceName: "A", sentiment: 0 },
      { articleId: 1, entityId: 10, effectiveAt: new Date("2026-07-15T09:00:00Z"), arrivalAt: new Date("2026-07-15T09:00:00Z"), sourceName: "A", sentiment: 0 },
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0].entityA).toBe(10);
    expect(rows[0].entityB).toBe(30);
  });

  it("aggregates article_count across articles and tracks first/last seen", () => {
    const rows = rollupEntityEdges([
      { articleId: 1, entityId: 10, effectiveAt: new Date("2026-07-15T09:00:00Z"), arrivalAt: new Date("2026-07-15T09:00:00Z"), sourceName: "A", sentiment: 0 },
      { articleId: 1, entityId: 20, effectiveAt: new Date("2026-07-15T09:00:00Z"), arrivalAt: new Date("2026-07-15T09:00:00Z"), sourceName: "A", sentiment: 0 },
      { articleId: 2, entityId: 10, effectiveAt: new Date("2026-07-15T12:00:00Z"), arrivalAt: new Date("2026-07-15T12:00:00Z"), sourceName: "B", sentiment: 0 },
      { articleId: 2, entityId: 20, effectiveAt: new Date("2026-07-15T12:00:00Z"), arrivalAt: new Date("2026-07-15T12:00:00Z"), sourceName: "B", sentiment: 0 },
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0].articleCount).toBe(2);
    expect(rows[0].firstSeenAt).toBe("2026-07-15T09:00:00.000Z");
    expect(rows[0].lastSeenAt).toBe("2026-07-15T12:00:00.000Z");
  });

  it("does not create an edge for an article with only one resolved entity", () => {
    const rows = rollupEntityEdges([
      { articleId: 1, entityId: 10, effectiveAt: new Date("2026-07-15T09:00:00Z"), arrivalAt: new Date("2026-07-15T09:00:00Z"), sourceName: "A", sentiment: 0 },
    ]);
    expect(rows).toHaveLength(0);
  });

  it("keys first/last seen on arrivalAt (watch time), ignoring effectiveAt (news time) entirely", () => {
    const rows = rollupEntityEdges([
      { articleId: 1, entityId: 10, effectiveAt: new Date("2026-07-01T09:00:00Z"), arrivalAt: new Date("2026-07-14T09:00:00Z"), sourceName: "A", sentiment: 0 },
      { articleId: 1, entityId: 20, effectiveAt: new Date("2026-07-01T09:00:00Z"), arrivalAt: new Date("2026-07-14T09:00:00Z"), sourceName: "A", sentiment: 0 },
      { articleId: 2, entityId: 10, effectiveAt: new Date("2026-07-01T09:00:00Z"), arrivalAt: new Date("2026-07-15T09:00:00Z"), sourceName: "B", sentiment: 0 },
      { articleId: 2, entityId: 20, effectiveAt: new Date("2026-07-01T09:00:00Z"), arrivalAt: new Date("2026-07-15T09:00:00Z"), sourceName: "B", sentiment: 0 },
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0].firstSeenAt).toBe("2026-07-14T09:00:00.000Z");
    expect(rows[0].lastSeenAt).toBe("2026-07-15T09:00:00.000Z");
  });
});

describe("rollupRelations", () => {
  type Relation = "acquisition" | "investment";
  function occurrence(overrides: Partial<{ sourceId: number; targetId: number; relation: Relation; articleId: number; arrivalAt: Date }>) {
    return {
      sourceId: 10,
      targetId: 20,
      relation: "acquisition" as Relation,
      articleId: 1,
      arrivalAt: new Date("2026-07-15T09:00:00Z"),
      ...overrides,
    };
  }

  it("rolls up a single occurrence into one row with article_count 1", () => {
    const rows = rollupRelations([occurrence({})]);
    expect(rows).toEqual([{
      sourceId: 10, targetId: 20, relation: "acquisition",
      firstSeenAt: "2026-07-15T09:00:00.000Z", lastSeenAt: "2026-07-15T09:00:00.000Z",
      articleCount: 1, evidenceArticleId: 1,
    }]);
  });

  it("keeps direction distinct: A->B and B->A never merge even for the same relation type", () => {
    const rows = rollupRelations([
      occurrence({ sourceId: 10, targetId: 20 }),
      occurrence({ sourceId: 20, targetId: 10 }),
    ]);
    expect(rows).toHaveLength(2);
  });

  it("keeps distinct relation types between the same pair as separate rows", () => {
    const rows = rollupRelations([
      occurrence({ relation: "acquisition" }),
      occurrence({ relation: "investment" }),
    ]);
    expect(rows).toHaveLength(2);
  });

  it("aggregates article_count and tracks first/last seen across multiple occurrences", () => {
    const rows = rollupRelations([
      occurrence({ articleId: 1, arrivalAt: new Date("2026-07-15T09:00:00Z") }),
      occurrence({ articleId: 2, arrivalAt: new Date("2026-07-16T09:00:00Z") }),
      occurrence({ articleId: 3, arrivalAt: new Date("2026-07-14T09:00:00Z") }),
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0].articleCount).toBe(3);
    expect(rows[0].firstSeenAt).toBe("2026-07-14T09:00:00.000Z");
    expect(rows[0].lastSeenAt).toBe("2026-07-16T09:00:00.000Z");
  });

  it("picks the latest-arriving article as evidence, regardless of input order", () => {
    const rows = rollupRelations([
      occurrence({ articleId: 1, arrivalAt: new Date("2026-07-16T09:00:00Z") }),
      occurrence({ articleId: 2, arrivalAt: new Date("2026-07-17T09:00:00Z") }),
      occurrence({ articleId: 3, arrivalAt: new Date("2026-07-15T09:00:00Z") }),
    ]);
    expect(rows[0].evidenceArticleId).toBe(2);
  });

  it("returns an empty array for no occurrences", () => {
    expect(rollupRelations([])).toEqual([]);
  });
});

describe("rollupCandidate", () => {
  function sighting(overrides: Partial<{ effectiveAt: Date; sourceName: string; title: string; roleContext: string; wikiTitle: string; coEntities: string[] }>) {
    return {
      articleId: 1,
      norm: "kestrel basin",
      display: "Kestrel Basin",
      typeHint: "region" as const,
      effectiveAt: new Date("2026-07-15T09:00:00Z"),
      sourceName: "Source A",
      title: "Kestrel Basin sees new activity",
      coEntities: [] as string[],
      ...overrides,
    };
  }

  it("starts day_count at 1 for a brand-new candidate", () => {
    const row = rollupCandidate("kestrel basin", [sighting({})], undefined);
    expect(row.dayCount).toBe(1);
    expect(row.mentionCount).toBe(1);
  });

  it("does not increment day_count for a second sighting on the same UTC day", () => {
    const existing = rollupCandidate("kestrel basin", [sighting({})], undefined);
    const row = rollupCandidate(
      "kestrel basin",
      [sighting({ effectiveAt: new Date("2026-07-15T18:00:00Z"), sourceName: "Source B" })],
      existing,
    );
    expect(row.dayCount).toBe(1);
    expect(row.mentionCount).toBe(2);
  });

  it("increments day_count when a sighting lands on a later UTC day", () => {
    const existing = rollupCandidate("kestrel basin", [sighting({})], undefined);
    const row = rollupCandidate(
      "kestrel basin",
      [sighting({ effectiveAt: new Date("2026-07-16T09:00:00Z"), sourceName: "Source B" })],
      existing,
    );
    expect(row.dayCount).toBe(2);
  });

  it("increments once per crossed day even across multiple days within one batch", () => {
    const row = rollupCandidate(
      "kestrel basin",
      [
        sighting({ effectiveAt: new Date("2026-07-15T09:00:00Z") }),
        sighting({ effectiveAt: new Date("2026-07-16T09:00:00Z"), sourceName: "Source B" }),
        sighting({ effectiveAt: new Date("2026-07-17T09:00:00Z"), sourceName: "Source C" }),
      ],
      undefined,
    );
    expect(row.dayCount).toBe(3);
  });

  it("caps source_names at 10 and sample_titles at 3, deduping repeats", () => {
    const sightings = Array.from({ length: 12 }, (_, i) =>
      sighting({ sourceName: `Source ${i}`, title: `Title ${i % 4}`, effectiveAt: new Date("2026-07-15T09:00:00Z") }),
    );
    const row = rollupCandidate("kestrel basin", sightings, undefined);
    expect(row.sourceNames).toHaveLength(10);
    expect(row.sampleTitles).toHaveLength(3);
  });

  it("keeps the longest display for a new row, but preserves an existing display_name", () => {
    const row = rollupCandidate(
      "kestrel basin",
      [sighting({}), sighting({ sourceName: "Source B" })],
      { nameNorm: "kestrel basin", displayName: "kestrel basin region", typeHint: "region", firstSeenAt: new Date("2026-07-14T00:00:00Z"), lastSeenAt: new Date("2026-07-14T00:00:00Z"), mentionCount: 1, sourceNames: [], dayCount: 1, sampleTitles: [], contexts: [], coEntities: [], wikiTitle: null },
    );
    expect(row.displayName).toBe("kestrel basin region");
  });

  it("takes the newest LLM Wikipedia title for a new row, and keeps a stored one", () => {
    const fresh = rollupCandidate("kestrel basin", [
      sighting({ wikiTitle: "Kestrel Basin (old)", effectiveAt: new Date("2026-07-15T08:00:00Z") }),
      sighting({ wikiTitle: "Kestrel Basin", effectiveAt: new Date("2026-07-15T09:00:00Z") }),
      sighting({ effectiveAt: new Date("2026-07-15T10:00:00Z") }),
    ], undefined);
    expect(fresh.wikiTitle).toBe("Kestrel Basin");
    expect(rollupCandidate("kestrel basin", [sighting({ wikiTitle: "Other" })], fresh).wikiTitle).toBe("Kestrel Basin");
    expect(rollupCandidate("kestrel basin", [sighting({})], undefined).wikiTitle).toBeNull();
  });
});

describe("processNewArticles resolution order and idempotency", () => {
  const headRow = {
    id: "1",
    title: "Zebravik officials met near Kestrel Basin today.",
    summary: "",
    published_at: "2026-07-15T09:00:00Z",
    first_seen_at: "2026-07-15T09:00:00Z",
    source_name: "Source A",
  };

  it("resolves a dismissed registry entity as a normal mention and writes no candidate for it", async () => {
    const { sql, calls } = makeMockSql(withNoPendingBatch((call) => {
      if (call.query.includes("FROM articles a")) return [headRow];
      if (call.query.includes("SELECT id, canonical_name, type, aliases")) {
        return [{ id: "99", canonical_name: "Kestrel Basin", type: "region", aliases: [], status: "dismissed" }];
      }
      if (call.query.includes("INSERT INTO entities")) return [];
      if (call.query.includes("SELECT name_norm")) return [];
      return [];
    }));

    const stats = await processNewArticles(sql);

    expect(stats.newEntities).toBe(0);
    expect(stats.mentionsWritten).toBeGreaterThan(0);

    const articleEntitiesCall = findCall(calls, "INSERT INTO article_entities");
    expect(articleEntitiesCall).toBeDefined();
    expect(articleEntitiesCall!.values[1]).toContain(99);

    const candidatesUpsertCall = findCall(calls, "INSERT INTO entity_candidates");
    if (candidatesUpsertCall) {
      const payload = JSON.parse(candidatesUpsertCall.values[0] as string);
      expect(payload.some((p: { name_norm: string }) => p.name_norm === "kestrel basin")).toBe(false);
    }
  });

  it("links a first-party source's actor when the title does not name it", async () => {
    const { sql, calls } = makeMockSql(withNoPendingBatch((call) => {
      if (call.query.includes("FROM articles a")) {
        return [{ ...headRow, title: "Can Your Agent's Memory Find the Answer? Introducing recall-eval", source_name: "Hugging Face Blog" }];
      }
      if (call.query.includes("SELECT id, canonical_name, type, aliases")) {
        return [{ id: "696", canonical_name: "Hugging Face", type: "company", aliases: [], status: "tracked" }];
      }
      return [];
    }));

    await processNewArticles(sql);

    expect(findCall(calls, "INSERT INTO article_entities")!.values[1]).toEqual([696]);
  });

  it("creates the actor entity when the registry does not hold it", async () => {
    const { sql, calls } = makeMockSql(withNoPendingBatch((call) => {
      if (call.query.includes("FROM articles a")) return [{ ...headRow, title: "A new evolutionary model merge", source_name: "Sakana AI" }];
      if (call.query.includes("SELECT id, canonical_name, type, aliases")) return [];
      if (call.query.includes("INSERT INTO entities")) return [{ id: "900", canonical_name: "Sakana AI" }];
      return [];
    }));

    const stats = await processNewArticles(sql);

    expect(stats.newEntities).toBe(1);
    expect(findCall(calls, "INSERT INTO entities")!.values[1]).toEqual(["Sakana AI"]);
    expect(findCall(calls, "INSERT INTO article_entities")!.values[1]).toEqual([900]);
  });

  it("resolves a new surface form by its LLM wiki title and stores it as an alias", async () => {
    const { sql, calls } = makeMockSql(withNoPendingBatch((call) => {
      if (call.query.includes("FROM articles a")) return [{ ...headRow, title: "WIKIHIT wins Navy contract", summary: "" }];
      if (call.query.includes("SELECT id, canonical_name, type, aliases")) {
        return [{ id: "70", canonical_name: "Huntington Ingalls Industries", type: "organization", aliases: [], wiki_title: "Huntington_Ingalls_Industries" }];
      }
      return [];
    }));
    await processNewArticles(sql);
    expect(findCall(calls, "INSERT INTO article_entities")!.values[1]).toEqual([70]);
    const aliasCall = findCall(calls, "array_append(entities.aliases");
    expect(aliasCall!.values).toEqual([[70], ["HII"]]);
    expect(findCall(calls, "INSERT INTO entity_candidates")).toBeUndefined();
  });

  it("writes no alias when the wiki title matches no stored entity", async () => {
    const { sql, calls } = makeMockSql(withNoPendingBatch((call) => {
      if (call.query.includes("FROM articles a")) return [{ ...headRow, title: "WIKIHIT wins Navy contract", summary: "" }];
      if (call.query.includes("SELECT id, canonical_name, type, aliases")) {
        return [{ id: "71", canonical_name: "Coca-Cola", type: "company", aliases: [], wiki_title: "Coca-Cola" }];
      }
      return [];
    }));
    await processNewArticles(sql);
    expect(findCall(calls, "array_append(entities.aliases")).toBeUndefined();
  });

  it("counts one mention, not two, when an article's text matches two aliases of the same entity", async () => {
    const { sql, calls } = makeMockSql(withNoPendingBatch((call) => {
      if (call.query.includes("FROM articles a")) {
        return [{ ...headRow, title: "Kestrel Basin, also known as Kestrel Valley, saw new activity today.", summary: "" }];
      }
      if (call.query.includes("SELECT id, canonical_name, type, aliases")) {
        return [{ id: "50", canonical_name: "Kestrel Basin", type: "region", aliases: ["kestrel valley", "Kestrel Valley"] }];
      }
      if (call.query.includes("INSERT INTO entities")) return [];
      if (call.query.includes("SELECT name_norm")) return [];
      return [];
    }));

    const stats = await processNewArticles(sql);
    expect(stats.mentionsWritten).toBe(1);

    const articleEntitiesCall = findCall(calls, "INSERT INTO article_entities");
    expect(articleEntitiesCall!.values[0]).toEqual([1]);
    expect(articleEntitiesCall!.values[1]).toEqual([50]);

    const hourlyCall = findCall(calls, "INSERT INTO entity_mentions_hourly");
    const mentionsArray = hourlyCall!.values[2] as number[];
    expect(mentionsArray).toEqual([1]);
  });

  it("creates a new entity for a first-time dictionary hit and links article_entities to its returned id", async () => {
    const { sql, calls } = makeMockSql(withNoPendingBatch((call) => {
      if (call.query.includes("FROM articles a")) {
        return [{ ...headRow, title: "Russia announces new policy.", summary: "" }];
      }
      if (call.query.includes("SELECT id, canonical_name, type, aliases")) return [];
      if (call.query.includes("INSERT INTO entities")) {
        return [{ id: "5", canonical_name: "Russia" }];
      }
      if (call.query.includes("SELECT name_norm")) return [];
      return [];
    }));

    const stats = await processNewArticles(sql);
    expect(stats.newEntities).toBe(1);

    const articleEntitiesCall = findCall(calls, "INSERT INTO article_entities");
    expect(articleEntitiesCall!.values[1]).toContain(5);
  });

  it("accumulates an unresolved candidate that matches neither the registry nor a dictionary", async () => {
    const { sql, calls } = makeMockSql(withNoPendingBatch((call) => {
      if (call.query.includes("FROM articles a")) {
        return [{ ...headRow, title: "Jonas Kestrel toured the facility today.", summary: "" }];
      }
      if (call.query.includes("SELECT id, canonical_name, type, aliases")) return [];
      if (call.query.includes("INSERT INTO entities")) return [];
      if (call.query.includes("SELECT name_norm")) return [];
      return [];
    }));

    const stats = await processNewArticles(sql);
    expect(stats.candidatesTouched).toBeGreaterThan(0);

    const candidatesUpsertCall = findCall(calls, "INSERT INTO entity_candidates");
    expect(candidatesUpsertCall).toBeDefined();
    const payload = JSON.parse(candidatesUpsertCall!.values[0] as string);
    expect(payload.some((p: { name_norm: string }) => p.name_norm === "jonas kestrel")).toBe(true);
  });
});

describe("review fix-pack: processed marker, last_seen_at bump, per-article resilience", () => {
  it("marks articles processed as the final statement of a successful run", async () => {
    const headRow = {
      id: "1", title: "Russia and China sign new trade deal.", summary: "",
      published_at: "2026-07-15T09:00:00Z", first_seen_at: "2026-07-15T09:00:00Z", source_name: "Source A",
    };
    const { sql, calls } = makeMockSql(withNoPendingBatch((call) => {
      if (call.query.includes("FROM articles a")) return [headRow];
      if (call.query.includes("SELECT id, canonical_name, type, aliases")) return [];
      if (call.query.includes("INSERT INTO entities")) {
        return [{ id: "1", canonical_name: "Russia" }, { id: "2", canonical_name: "China" }];
      }
      if (call.query.includes("SELECT name_norm")) return [];
      return [];
    }));

    await processNewArticles(sql);

    const lastCall = calls[calls.length - 1];
    expect(lastCall.query).toContain("UPDATE articles SET entities_processed_at = now()");
    expect(lastCall.values[0]).toEqual([1]);
  });

  it("bumps last_seen_at once per entity, grouped to the max effective time across the batch", async () => {
    const article1 = {
      id: "1", title: "Russia announces new policy.", summary: "",
      published_at: "2026-07-15T09:00:00Z", first_seen_at: "2026-07-15T09:00:00Z", source_name: "Source A",
    };
    const article2 = {
      id: "2", title: "Russia responds to sanctions pressure.", summary: "",
      published_at: "2026-07-15T14:00:00Z", first_seen_at: "2026-07-15T14:00:00Z", source_name: "Source B",
    };
    const { sql, calls } = makeMockSql(withNoPendingBatch((call) => {
      if (call.query.includes("FROM articles a")) return [article1, article2];
      if (call.query.includes("SELECT id, canonical_name, type, aliases")) {
        return [{ id: "7", canonical_name: "Russia", type: "country", aliases: [] }];
      }
      if (call.query.includes("INSERT INTO entities")) return [];
      if (call.query.includes("SELECT name_norm")) return [];
      return [];
    }));

    await processNewArticles(sql);

    const bumpCall = calls.find((c) => c.query.includes("UPDATE entities SET last_seen_at"));
    expect(bumpCall).toBeDefined();
    expect(bumpCall!.values[0]).toEqual([7]);
    expect(bumpCall!.values[1]).toEqual(["2026-07-15T14:00:00.000Z"]);
  });

  it("skips an article whose extraction throws, while the rest of the batch still commits", async () => {
    const poisonArticle = {
      id: "1", title: "POISON pathological title.", summary: "",
      published_at: "2026-07-15T09:00:00Z", first_seen_at: "2026-07-15T09:00:00Z", source_name: "Source A",
    };
    const goodArticle = {
      id: "2", title: "Russia announces new policy.", summary: "",
      published_at: "2026-07-15T09:00:00Z", first_seen_at: "2026-07-15T09:00:00Z", source_name: "Source B",
    };
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const { sql, calls } = makeMockSql(withNoPendingBatch((call) => {
      if (call.query.includes("FROM articles a")) return [poisonArticle, goodArticle];
      if (call.query.includes("SELECT id, canonical_name, type, aliases")) return [];
      if (call.query.includes("INSERT INTO entities")) return [{ id: "5", canonical_name: "Russia" }];
      if (call.query.includes("SELECT name_norm")) return [];
      return [];
    }));

    const stats = await processNewArticles(sql);

    expect(stats.articlesProcessed).toBe(1);
    expect(consoleErrorSpy).toHaveBeenCalledWith(expect.stringContaining("article 1"), expect.anything());

    const markCall = calls[calls.length - 1];
    expect(markCall.query).toContain("entities_processed_at = now()");
    expect(markCall.values[0]).toEqual([2]);

    consoleErrorSpy.mockRestore();
  });
});

describe("chunkArticles", () => {
  it("splits into chunks of the given size, with a smaller final chunk", () => {
    const items = Array.from({ length: 7 }, (_, i) => i);
    expect(chunkArticles(items, 3)).toEqual([[0, 1, 2], [3, 4, 5], [6]]);
  });

  it("returns a single chunk when every item fits within size", () => {
    expect(chunkArticles([1, 2], 25)).toEqual([[1, 2]]);
  });

  it("returns an empty array for an empty input", () => {
    expect(chunkArticles([], 25)).toEqual([]);
  });
});

describe("no pending batch, LLM configured: submitting a new batch", () => {
  const headRow = {
    id: "1",
    title: "Firstname Lastname met officials in Iran today.",
    summary: "",
    published_at: "2026-07-15T09:00:00Z",
    first_seen_at: "2026-07-15T09:00:00Z",
    source_name: "Source A",
  };

  beforeEach(() => {
    vi.mocked(isLlmConfigured).mockReturnValue(true);
  });

  afterEach(() => {
    vi.mocked(isLlmConfigured).mockReturnValue(false);
    vi.mocked(submitBatch).mockReset();
  });

  it("submits a batch and processes nothing this tick — no candidates/relations/mentions written for the submitted heads", async () => {
    vi.mocked(submitBatch).mockResolvedValue({ ok: true, batchId: "batch_1" });
    const { sql, calls } = makeMockSql(withNoPendingBatch((call) => {
      if (call.query.includes("FROM articles a")) return [headRow];
      return [];
    }));

    const stats = await processNewArticles(sql);

    expect(stats.articlesProcessed).toBe(0);
    expect(stats.llm.batch).toEqual({ submittedArticles: 1, retrievedArticles: 0, pendingAgeMinutes: null });
    expect(findCall(calls, "INSERT INTO article_entities")).toBeUndefined();
    const insertBatchCall = findCall(calls, "INSERT INTO llm_batches");
    expect(insertBatchCall).toBeDefined();
    expect(insertBatchCall!.values).toEqual(["batch_1", expect.any(String), [1]]);
  });

  it("sends a post's stored opening text to the batch with its title", async () => {
    vi.mocked(submitBatch).mockResolvedValue({ ok: true, batchId: "batch_1" });
    const { sql } = makeMockSql(withNoPendingBatch((call) => {
      if (call.query.includes("FROM articles a")) return [{ ...headRow, page_excerpt: "A Blog post by IBM Research. We present RAD-TFM." }, { ...headRow, id: "2" }];
      return [];
    }));

    await processNewArticles(sql);

    const chunks = vi.mocked(submitBatch).mock.lastCall![2];
    expect(chunks[0].map((a) => a.excerpt)).toEqual(["A Blog post by IBM Research. We present RAD-TFM.", ""]);
  });

  it("falls back to heuristic extraction this tick on a submit failure, tallying the reason", async () => {
    vi.mocked(submitBatch).mockResolvedValue({ ok: false, reason: "submit_http_529" });
    const russiaHead = { ...headRow, title: "Russia announces new policy." };
    const { sql } = makeMockSql(withNoPendingBatch((call) => {
      if (call.query.includes("FROM articles a")) return [russiaHead];
      if (call.query.includes("SELECT id, canonical_name, type, aliases")) return [];
      if (call.query.includes("INSERT INTO entities")) return [{ id: "5", canonical_name: "Russia" }];
      if (call.query.includes("SELECT name_norm")) return [];
      return [];
    }));

    const stats = await processNewArticles(sql);

    expect(stats.newEntities).toBe(1); // Russia still resolves via the heuristic dictionary layer
    expect(stats.llm.used).toBe(false);
    expect(stats.llm.failureReasons).toEqual({ submit_http_529: 1 });
  });

  it("does not submit when the budget gate blocks it, falling back to heuristics", async () => {
    vi.mocked(submitBatch).mockResolvedValue({ ok: false, reason: "budget_gate" });
    const russiaHead = { ...headRow, title: "Russia announces new policy." };
    const { sql } = makeMockSql(withNoPendingBatch((call) => {
      if (call.query.includes("FROM articles a")) return [russiaHead];
      if (call.query.includes("SELECT id, canonical_name, type, aliases")) return [];
      if (call.query.includes("INSERT INTO entities")) return [{ id: "5", canonical_name: "Russia" }];
      if (call.query.includes("SELECT name_norm")) return [];
      return [];
    }));

    const stats = await processNewArticles(sql);
    expect(stats.newEntities).toBe(1);
    expect(stats.llm.failureReasons).toEqual({ budget_gate: 1 });
  });

  it("issues zero LLM-related queries (llm_usage/settings) when isLlmConfigured() is false, still checking for a pending batch", async () => {
    vi.mocked(isLlmConfigured).mockReturnValue(false);
    const russiaHead = { ...headRow, title: "Russia announces new policy." };
    const { sql, calls } = makeMockSql(withNoPendingBatch((call) => {
      if (call.query.includes("FROM articles a")) return [russiaHead];
      if (call.query.includes("SELECT id, canonical_name, type, aliases")) return [];
      if (call.query.includes("INSERT INTO entities")) return [{ id: "5", canonical_name: "Russia" }];
      if (call.query.includes("SELECT name_norm")) return [];
      return [];
    }));

    await processNewArticles(sql);

    expect(submitBatch).not.toHaveBeenCalled();
    expect(calls.some((c) => c.query.includes("llm_usage"))).toBe(false);
    expect(calls.some((c) => c.query.includes("FROM settings"))).toBe(false);
    expect(calls.some((c) => c.query.includes("FROM llm_batches"))).toBe(true);
  });
});

describe("pending batch: still in_progress", () => {
  beforeEach(() => {
    vi.mocked(isLlmConfigured).mockReturnValue(true);
  });

  afterEach(() => {
    vi.mocked(isLlmConfigured).mockReturnValue(false);
    vi.mocked(pollBatch).mockReset();
    vi.mocked(submitBatch).mockReset();
  });

  it("leaves the pending row's articles unselected this tick, skips submitting a new batch, and reports pendingAgeMinutes", async () => {
    vi.mocked(pollBatch).mockResolvedValue({ status: "in_progress" });
    const submittedAt = new Date(Date.now() - 12 * 60_000).toISOString();
    const { sql, calls } = makeMockSql((call) => {
      if (call.query.includes("FROM llm_batches")) return [{ batch_id: "batch_1", submitted_at: submittedAt, article_ids: ["1", "2"] }];
      return [];
    });

    const stats = await processNewArticles(sql);

    expect(stats.articlesProcessed).toBe(0);
    expect(stats.llm.batch.pendingAgeMinutes).toBeGreaterThanOrEqual(11);
    expect(stats.llm.batch.pendingAgeMinutes).toBeLessThanOrEqual(13);
    expect(submitBatch).not.toHaveBeenCalled();
    // Step 2 (select+submit) is skipped entirely while a batch remains pending.
    expect(calls.some((c) => c.query.includes("FROM articles a"))).toBe(false);
  });

  it("a poll failure also leaves the batch pending (status unknown) rather than resubmitting", async () => {
    vi.mocked(pollBatch).mockResolvedValue({ status: "failed", reason: "poll_http_500" });
    const submittedAt = new Date(Date.now() - 5 * 60_000).toISOString();
    const { sql } = makeMockSql((call) => {
      if (call.query.includes("FROM llm_batches")) return [{ batch_id: "batch_1", submitted_at: submittedAt, article_ids: ["1"] }];
      return [];
    });

    const stats = await processNewArticles(sql);

    expect(stats.llm.failureReasons).toEqual({ poll_http_500: 1 });
    expect(submitBatch).not.toHaveBeenCalled();
  });
});

describe("pending batch: past 6h", () => {
  const pendingHead = {
    id: "1", title: "Russia announces new policy.", summary: "",
    published_at: "2026-07-15T09:00:00Z", first_seen_at: "2026-07-15T09:00:00Z", source_name: "Source A",
  };
  const submittedAt = new Date(Date.now() - 7 * 60 * 60_000).toISOString(); // 7h old

  function makeSql() {
    return makeMockSql((call) => {
      if (call.query.includes("FROM llm_batches")) return [{ batch_id: "batch_1", submitted_at: submittedAt, article_ids: ["1"] }];
      if (call.query.includes("FROM articles a") && !call.query.includes("dup_group_id")) return [pendingHead];
      if (call.query.includes("SELECT id, canonical_name, type, aliases")) return [];
      if (call.query.includes("INSERT INTO entities")) return [{ id: "5", canonical_name: "Russia" }];
      if (call.query.includes("SELECT name_norm")) return [];
      return [];
    });
  }

  beforeEach(() => {
    vi.mocked(isLlmConfigured).mockReturnValue(true);
  });

  afterEach(() => {
    vi.mocked(isLlmConfigured).mockReturnValue(false);
    vi.mocked(pollBatch).mockReset();
    vi.mocked(fetchBatchResults).mockReset();
  });

  it("still in_progress: heuristic-processes the pending articles, tallies abandoned_timeout, and deletes the row", async () => {
    vi.mocked(pollBatch).mockResolvedValue({ status: "in_progress" });
    const { sql, calls } = makeSql();

    const stats = await processNewArticles(sql);

    expect(pollBatch).toHaveBeenCalledWith("batch_1");
    expect(stats.newEntities).toBe(1); // heuristic dictionary layer still resolves Russia
    expect(stats.llm.used).toBe(false);
    expect(stats.llm.failureReasons).toEqual({ abandoned_timeout: 1 });
    expect(findCall(calls, "DELETE FROM llm_batches")).toBeDefined();
  });

  it("poll failure: tallies the poll reason and abandoned_timeout, and heuristic-processes", async () => {
    vi.mocked(pollBatch).mockResolvedValue({ status: "failed", reason: "poll_http_500" });
    const { sql } = makeSql();

    const stats = await processNewArticles(sql);

    expect(stats.llm.failureReasons).toEqual({ poll_http_500: 1, abandoned_timeout: 1 });
    expect(stats.llm.used).toBe(false);
  });

  it("ended: applies the results instead of abandoning them", async () => {
    vi.mocked(pollBatch).mockResolvedValue({ status: "ended", resultsUrl: "https://x/results" });
    vi.mocked(fetchBatchResults).mockResolvedValue({
      byChunk: new Map([[0, {
        candidates: new Map([[0, [{ display: "Nano Banana 3", norm: "nano banana 3", typeHint: "product" as const, layer: "llm" as const, prominence: "known" as const }]]]),
        relations: new Map(),
        topics: new Map([[0, "AI"]]),
        titlesEn: new Map(),
      }]]),
      chunkFailures: new Map(),
      inputTokens: 1000,
      outputTokens: 500,
    });
    const { sql, calls } = makeSql();

    const stats = await processNewArticles(sql);

    expect(stats.llm.used).toBe(true);
    expect(stats.llm.articles).toBe(1);
    expect(stats.llm.failureReasons).toEqual({});
    const candidatesUpsertCall = findCall(calls, "INSERT INTO entity_candidates");
    const payload = JSON.parse(candidatesUpsertCall!.values[0] as string) as { name_norm: string }[];
    expect(payload.map((p) => p.name_norm)).toContain("nano banana 3");
    expect(findCall(calls, "DELETE FROM llm_batches")).toBeDefined();
  });
});

describe("pending batch: isLlmConfigured() false with a row present", () => {
  it("heuristic-processes the pending articles immediately (cannot poll without a key) and deletes the row", async () => {
    const pendingHead = {
      id: "1", title: "Russia announces new policy.", summary: "",
      published_at: "2026-07-15T09:00:00Z", first_seen_at: "2026-07-15T09:00:00Z", source_name: "Source A",
    };
    const { sql, calls } = makeMockSql((call) => {
      if (call.query.includes("FROM llm_batches")) return [{ batch_id: "batch_1", submitted_at: new Date().toISOString(), article_ids: ["1"] }];
      if (call.query.includes("FROM articles a") && !call.query.includes("dup_group_id")) return [pendingHead];
      if (call.query.includes("SELECT id, canonical_name, type, aliases")) return [];
      if (call.query.includes("INSERT INTO entities")) return [{ id: "5", canonical_name: "Russia" }];
      if (call.query.includes("SELECT name_norm")) return [];
      return [];
    });

    const stats = await processNewArticles(sql);

    expect(stats.newEntities).toBe(1);
    expect(stats.llm.failureReasons).toEqual({ no_api_key_pending: 1 });
    expect(findCall(calls, "DELETE FROM llm_batches")).toBeDefined();
  });
});

describe("pending batch: ended", () => {
  const pendingHeads = [
    { id: "1", title: "Firstname Lastname met officials in Iran today.", summary: "", published_at: "2026-07-15T09:00:00Z", first_seen_at: "2026-07-15T09:00:00Z", source_name: "Source A" },
  ];

  function makeSql(handler: (call: RecordedCall) => SqlRow[]) {
    return makeMockSql((call) => {
      if (call.query.includes("FROM llm_batches")) return [{ batch_id: "batch_1", submitted_at: new Date().toISOString(), article_ids: ["1"] }];
      if (call.query.includes("FROM articles a") && !call.query.includes("dup_group_id")) return pendingHeads;
      return handler(call);
    });
  }

  beforeEach(() => {
    vi.mocked(isLlmConfigured).mockReturnValue(true);
  });

  afterEach(() => {
    vi.mocked(isLlmConfigured).mockReturnValue(false);
    vi.mocked(pollBatch).mockReset();
    vi.mocked(fetchBatchResults).mockReset();
  });

  it("applies a succeeded chunk's results through the real parser, records batch usage, deletes the row, then submits nothing new this tick", async () => {
    vi.mocked(pollBatch).mockResolvedValue({ status: "ended", resultsUrl: "https://x/results" });
    vi.mocked(fetchBatchResults).mockResolvedValue({
      byChunk: new Map([[0, {
        candidates: new Map([[0, [{ display: "Firstname Lastname", norm: "firstname lastname", typeHint: "person" as const, layer: "llm" as const, roleContext: "former IRGC commander", prominence: "known" as const }]]]),
        relations: new Map(),
        topics: new Map([[0, "Iran conflict"]]),
        titlesEn: new Map([[0, "Iran strikes continue"]]),
      }]]),
      chunkFailures: new Map(),
      inputTokens: 1000,
      outputTokens: 500,
    });
    const { sql, calls } = makeSql((call) => {
      if (call.query.includes("SELECT id, canonical_name, type, aliases")) return [];
      if (call.query.includes("INSERT INTO entities")) return [{ id: "1", canonical_name: "Iran" }];
      if (call.query.includes("SELECT name_norm")) return [];
      return [];
    });

    const stats = await processNewArticles(sql);

    expect(stats.llm.used).toBe(true);
    expect(stats.llm.articles).toBe(1);
    expect(stats.llm.batch).toEqual({ submittedArticles: 0, retrievedArticles: 1, pendingAgeMinutes: null });
    expect(stats.llm.errorSamples).toBeUndefined(); // success path: field omitted, not an empty array
    expect(stats.newEntities).toBe(1); // Iran, via the dictionary layer union

    const { recordBatchUsage } = await import("../llm-extract");
    expect(recordBatchUsage).toHaveBeenCalledWith(sql, "2026-07", 1000, 500);
    expect(findCall(calls, "DELETE FROM llm_batches")).toBeDefined();

    const topicCall = findCall(calls, "UPDATE articles SET topic");
    expect(topicCall!.values[0]).toEqual([1]);
    expect(topicCall!.values[1]).toEqual(["Iran conflict"]);
    expect(topicCall!.values[2]).toEqual(["Iran strikes continue"]);

    const candidatesUpsertCall = findCall(calls, "INSERT INTO entity_candidates");
    const payload = JSON.parse(candidatesUpsertCall!.values[0] as string) as { name_norm: string; contexts: string[]; co_entities: string[] }[];
    const person = payload.find((p) => p.name_norm === "firstname lastname");
    expect(person!.contexts).toEqual(["former IRGC commander"]);
    expect(person!.co_entities).toEqual(["Iran"]);
  });

  it("falls back to heuristics for an errored/canceled/expired chunk, tallying chunk_<reason>", async () => {
    vi.mocked(pollBatch).mockResolvedValue({ status: "ended", resultsUrl: "https://x/results" });
    vi.mocked(fetchBatchResults).mockResolvedValue({
      byChunk: new Map(),
      chunkFailures: new Map([[0, "errored"]]),
      inputTokens: 0,
      outputTokens: 0,
    });
    const russiaHeads = [{ ...pendingHeads[0], title: "Russia announces new policy." }];
    const { sql } = makeMockSql((call) => {
      if (call.query.includes("FROM llm_batches")) return [{ batch_id: "batch_1", submitted_at: new Date().toISOString(), article_ids: ["1"] }];
      if (call.query.includes("FROM articles a") && !call.query.includes("dup_group_id")) return russiaHeads;
      if (call.query.includes("SELECT id, canonical_name, type, aliases")) return [];
      if (call.query.includes("INSERT INTO entities")) return [{ id: "5", canonical_name: "Russia" }];
      if (call.query.includes("SELECT name_norm")) return [];
      return [];
    });

    const stats = await processNewArticles(sql);

    expect(stats.newEntities).toBe(1); // heuristic dictionary layer still resolves Russia
    expect(stats.llm.used).toBe(false);
    expect(stats.llm.failureReasons).toEqual({ chunk_errored: 1 });
  });

  it("falls back to heuristics for the whole batch when the results fetch itself fails", async () => {
    vi.mocked(pollBatch).mockResolvedValue({ status: "ended", resultsUrl: "https://x/results" });
    vi.mocked(fetchBatchResults).mockResolvedValue({ reason: "results_http_500" });
    const russiaHeads = [{ ...pendingHeads[0], title: "Russia announces new policy." }];
    const { sql } = makeMockSql((call) => {
      if (call.query.includes("FROM llm_batches")) return [{ batch_id: "batch_1", submitted_at: new Date().toISOString(), article_ids: ["1"] }];
      if (call.query.includes("FROM articles a") && !call.query.includes("dup_group_id")) return russiaHeads;
      if (call.query.includes("SELECT id, canonical_name, type, aliases")) return [];
      if (call.query.includes("INSERT INTO entities")) return [{ id: "5", canonical_name: "Russia" }];
      if (call.query.includes("SELECT name_norm")) return [];
      return [];
    });

    const stats = await processNewArticles(sql);

    expect(stats.newEntities).toBe(1);
    expect(stats.llm.failureReasons).toEqual({ results_http_500: 1 });
  });

  it("exactly-once guard: an article already processed (absent from the re-query) is silently skipped, not double-written", async () => {
    vi.mocked(pollBatch).mockResolvedValue({ status: "ended", resultsUrl: "https://x/results" });
    vi.mocked(fetchBatchResults).mockResolvedValue({
      byChunk: new Map([[0, { candidates: new Map([[0, [{ display: "Russia", norm: "russia", typeHint: "country" as const, layer: "llm" as const, prominence: "famous" as const }]]]), relations: new Map(), topics: new Map(), titlesEn: new Map() }]]),
      chunkFailures: new Map(),
      inputTokens: 100,
      outputTokens: 50,
    });
    const neutralHead = { id: "1", title: "Local officials made an announcement today.", summary: "", published_at: "2026-07-15T09:00:00Z", first_seen_at: "2026-07-15T09:00:00Z", source_name: "Source A" };
    // Two ids were submitted together, but article 2 already got processed
    // by some other path — loadHeadsByIds' entities_processed_at IS NULL
    // filter means it's simply absent from the re-query.
    const { sql, calls } = makeMockSql((call) => {
      if (call.query.includes("FROM llm_batches")) return [{ batch_id: "batch_1", submitted_at: new Date().toISOString(), article_ids: ["1", "2"] }];
      if (call.query.includes("FROM articles a") && !call.query.includes("dup_group_id")) return [neutralHead]; // only id 1 returned
      if (call.query.includes("SELECT id, canonical_name, type, aliases")) return [];
      if (call.query.includes("INSERT INTO entities")) return [{ id: "5", canonical_name: "Russia" }];
      if (call.query.includes("SELECT name_norm")) return [];
      return [];
    });

    const stats = await processNewArticles(sql);

    expect(stats.articlesProcessed).toBe(1);
    const markCall = calls[calls.length - 1];
    expect(markCall.query).toContain("entities_processed_at = now()");
    expect(markCall.values[0]).toEqual([1]); // id 2 never appears anywhere
  });
});

describe("pending batch: versioned product names", () => {
  const heads = [
    { id: "1", title: "Gemini Decision 2: A frontier decision model", summary: "", published_at: "2026-07-15T09:00:00Z", first_seen_at: "2026-07-15T09:00:00Z", source_name: "Source A" },
  ];

  beforeEach(() => {
    vi.mocked(isLlmConfigured).mockReturnValue(true);
  });

  afterEach(() => {
    vi.mocked(isLlmConfigured).mockReturnValue(false);
    vi.mocked(pollBatch).mockReset();
    vi.mocked(fetchBatchResults).mockReset();
  });

  it("stores the name with the version the title gives it", async () => {
    vi.mocked(pollBatch).mockResolvedValue({ status: "ended", resultsUrl: "https://x/results" });
    vi.mocked(fetchBatchResults).mockResolvedValue({
      byChunk: new Map([[0, {
        candidates: new Map([[0, [{ display: "Gemini", norm: "gemini", typeHint: "technology" as const, layer: "llm" as const, prominence: "known" as const }]]]),
        relations: new Map(),
        topics: new Map([[0, "AI"]]),
        titlesEn: new Map(),
      }]]),
      chunkFailures: new Map(),
      inputTokens: 1000,
      outputTokens: 500,
    });
    const { sql, calls } = makeMockSql((call) => {
      if (call.query.includes("FROM llm_batches")) return [{ batch_id: "batch_1", submitted_at: new Date().toISOString(), article_ids: ["1"] }];
      if (call.query.includes("FROM articles a") && !call.query.includes("dup_group_id")) return heads;
      return [];
    });

    await processNewArticles(sql);

    const payload = JSON.parse(findCall(calls, "INSERT INTO entity_candidates")!.values[0] as string) as { name_norm: string }[];
    expect(payload.map((p) => p.name_norm)).toEqual(["gemini decision 2"]);
  });

  it("tracks a new product in a first-party post when the owner tracks its maker", async () => {
    const post = { id: "2", title: "Introducing Skydive", summary: "", published_at: "2026-07-15T09:00:00Z", first_seen_at: "2026-07-15T09:00:00Z", source_name: "OpenAI News", link: "https://openai.com/index/skydive" };
    vi.mocked(pollBatch).mockResolvedValue({ status: "ended", resultsUrl: "https://x/results" });
    vi.mocked(fetchBatchResults).mockResolvedValue({
      byChunk: new Map([[0, {
        candidates: new Map([[0, [{ display: "Skydive", norm: "skydive", typeHint: "product" as const, layer: "llm" as const, prominence: "known" as const }]]]),
        relations: new Map(),
        topics: new Map([[0, "AI"]]),
        titlesEn: new Map(),
      }]]),
      chunkFailures: new Map(),
      inputTokens: 1000,
      outputTokens: 500,
    });
    const { sql, calls } = makeMockSql((call) => {
      if (call.query.includes("FROM llm_batches")) return [{ batch_id: "batch_1", submitted_at: new Date().toISOString(), article_ids: ["2"] }];
      if (call.query.includes("FROM articles a") && !call.query.includes("dup_group_id")) return [post];
      if (call.query.includes("FROM entities ORDER BY id")) return [{ id: "5", canonical_name: "OpenAI", type: "company", aliases: [], wiki_title: null, merged_into: null }];
      if (call.query.includes("AND followed AND merged_into IS NULL")) return [{ id: "5" }];
      if (call.query.includes("FROM entity_candidates")) return [{ name_norm: "skydive", display_name: "Skydive", type_hint: "product", first_seen_at: post.first_seen_at, last_seen_at: post.first_seen_at }];
      if (call.query.includes("INSERT INTO entities (canonical_name, type, first_seen_at")) return [{ id: "9" }];
      if (call.query.includes("SELECT merged_into, snooze_at")) return [{ merged_into: null, snooze_at: null, returned_at: null }];
      if (call.query.includes("tracked_via = ")) return [{ id: "9" }];
      return [];
    });

    const stats = await processNewArticles(sql);

    expect(stats.entities.trackedViaMaker).toBe(1);
    expect(findCall(calls, "tracked_via = ")!.values).toEqual(expect.arrayContaining([5, 9]));
  });
});

describe("renameRelations", () => {
  it("points relations at the grown names and leaves the rest", () => {
    const relations = [{ source: "Gemini", target: "Google DeepMind", relation: "other" as const }];
    expect(renameRelations(relations, new Map([["gemini", "Gemini Decision 2"]]))).toEqual([
      { source: "Gemini Decision 2", target: "Google DeepMind", relation: "other" },
    ]);
    expect(renameRelations(relations, new Map())).toBe(relations);
  });
});

describe("llm.errorSamples", () => {
  const pendingHeads = [
    { id: "1", title: "Pending headline", summary: "", published_at: "2026-07-15T09:00:00Z", first_seen_at: "2026-07-15T09:00:00Z", source_name: "Source A" },
  ];
  const freshHead = {
    id: "2", title: "Russia announces new policy.", summary: "",
    published_at: "2026-07-15T09:00:00Z", first_seen_at: "2026-07-15T09:00:00Z", source_name: "Source B",
  };

  beforeEach(() => {
    vi.mocked(isLlmConfigured).mockReturnValue(true);
  });

  afterEach(() => {
    vi.mocked(isLlmConfigured).mockReturnValue(false);
    vi.mocked(pollBatch).mockReset();
    vi.mocked(fetchBatchResults).mockReset();
    vi.mocked(submitBatch).mockReset();
  });

  it("carries a single sample through when only one failure happens this tick", async () => {
    vi.mocked(submitBatch).mockResolvedValue({ ok: false, reason: "submit_http_400", sample: "invalid_request_error: bad field" });
    const russiaHead = { ...freshHead, id: "1" };
    const { sql } = makeMockSql(withNoPendingBatch((call) => {
      if (call.query.includes("FROM articles a")) return [russiaHead];
      if (call.query.includes("SELECT id, canonical_name, type, aliases")) return [];
      if (call.query.includes("INSERT INTO entities")) return [{ id: "5", canonical_name: "Russia" }];
      if (call.query.includes("SELECT name_norm")) return [];
      return [];
    }));

    const stats = await processNewArticles(sql);

    expect(stats.llm.failureReasons).toEqual({ submit_http_400: 1 });
    expect(stats.llm.errorSamples).toEqual(["invalid_request_error: bad field"]);
  });

  // A results-fetch failure heuristic-processes the pending batch's own
  // articles (stillPending becomes false), so the SAME tick goes on to try
  // submitting a fresh batch for other unprocessed heads — a real scenario
  // where two distinct batch-endpoint failures land in one run.
  function makeTwoFailureSql(): { sql: Sql } {
    return makeMockSql((call) => {
      if (call.query.includes("FROM llm_batches")) return [{ batch_id: "batch_1", submitted_at: new Date().toISOString(), article_ids: ["1"] }];
      if (call.query.includes("FROM articles a") && !call.query.includes("dup_group_id")) return pendingHeads; // loadHeadsByIds re-query
      if (call.query.includes("FROM articles a")) return [freshHead]; // selectUnprocessedHeads
      if (call.query.includes("SELECT id, canonical_name, type, aliases")) return [];
      if (call.query.includes("INSERT INTO entities")) return [{ id: "5", canonical_name: "Russia" }];
      if (call.query.includes("SELECT name_norm")) return [];
      return [];
    });
  }

  it("two different failures in one tick produce two distinct samples", async () => {
    vi.mocked(pollBatch).mockResolvedValue({ status: "ended", resultsUrl: "https://x/results" });
    vi.mocked(fetchBatchResults).mockResolvedValue({ reason: "results_http_500", sample: "internal_server_error: results unavailable" });
    vi.mocked(submitBatch).mockResolvedValue({ ok: false, reason: "submit_http_400", sample: "invalid_request_error: bad field" });
    const { sql } = makeTwoFailureSql();

    const stats = await processNewArticles(sql);

    expect(stats.llm.failureReasons).toEqual({ results_http_500: 1, submit_http_400: 1 });
    expect(stats.llm.errorSamples).toEqual([
      "internal_server_error: results unavailable",
      "invalid_request_error: bad field",
    ]);
  });

  it("identical samples from two different failures collapse to one distinct entry", async () => {
    vi.mocked(pollBatch).mockResolvedValue({ status: "ended", resultsUrl: "https://x/results" });
    vi.mocked(fetchBatchResults).mockResolvedValue({ reason: "results_http_500", sample: "invalid_request_error: bad field" });
    vi.mocked(submitBatch).mockResolvedValue({ ok: false, reason: "submit_http_400", sample: "invalid_request_error: bad field" });
    const { sql } = makeTwoFailureSql();

    const stats = await processNewArticles(sql);

    expect(stats.llm.failureReasons).toEqual({ results_http_500: 1, submit_http_400: 1 });
    expect(stats.llm.errorSamples).toEqual(["invalid_request_error: bad field"]);
  });
});

describe("backfill: selection (one-off)", () => {
  const headRow = { id: "1", title: "Fresh head.", summary: "", published_at: "2026-11-17T01:00:00Z", first_seen_at: "2026-11-17T01:00:00Z", source_name: "A" };
  const backfillRows = [
    { id: "10", title: "Old one.", summary: "", published_at: "2026-11-11T01:00:00Z", first_seen_at: "2026-11-11T01:00:00Z", source_name: "A", entities_processed_at: null },
    { id: "11", title: "Old two.", summary: "", published_at: "2026-11-11T02:00:00Z", first_seen_at: "2026-11-11T02:00:00Z", source_name: "A", entities_processed_at: "2026-11-12T00:00:00Z" },
  ];

  function makeSql() {
    return makeMockSql(withNoPendingBatch((call) => {
      if (call.query.includes("FROM articles a")) return [headRow];
      if (call.query.includes("FROM articles bf")) return backfillRows;
      return [];
    }));
  }

  beforeEach(() => {
    vi.mocked(isLlmConfigured).mockReturnValue(true);
  });

  afterEach(() => {
    vi.mocked(isLlmConfigured).mockReturnValue(false);
    vi.mocked(submitBatch).mockReset();
  });

  it("tops the batch up with topic-less window heads, oldest first, within the per-run cap", async () => {
    vi.mocked(submitBatch).mockResolvedValue({ ok: true, batchId: "batch_bf" });
    const { sql, calls } = makeSql();

    const stats = await processNewArticles(sql);

    const selectCall = findCall(calls, "FROM articles bf")!;
    expect(selectCall.query).toContain("bf.topic IS NULL");
    expect(selectCall.query).toContain("bf.dup_group_id IS NULL");
    expect(selectCall.query).toContain("ORDER BY bf.first_seen_at ASC");
    expect(selectCall.values).toContain("2026-11-10T00:00:00Z");
    expect(selectCall.values).toContain("2026-11-17T00:00:00Z");
    expect(selectCall.values).toContain(399); // 400 cap minus the 1 fresh head
    expect(selectCall.values).toContainEqual([1]); // fresh head excluded
    const chunks = vi.mocked(submitBatch).mock.calls[0][2];
    expect(chunks.flat().map((a) => a.title)).toEqual(["Fresh head.", "Old one.", "Old two."]);
    expect(findCall(calls, "INSERT INTO llm_batches")!.values[2]).toEqual([1, 10, 11]);
    expect(stats.backfill).toEqual({ submitted: 2, remaining: 0 });
    expect(stats.llm.batch.submittedArticles).toBe(3);
  });

  it("leaves backfill articles untouched when the submit fails (budget gate unchanged)", async () => {
    vi.mocked(submitBatch).mockResolvedValue({ ok: false, reason: "budget_gate" });
    const { sql, calls } = makeSql();

    const stats = await processNewArticles(sql);

    expect(stats.llm.failureReasons).toEqual({ budget_gate: 1 });
    expect(stats.backfill.submitted).toBe(0);
    expect(stats.articlesProcessed).toBe(1); // only the fresh head, heuristically
    expect(findCall(calls, "INSERT INTO llm_batches")).toBeUndefined();
  });

  it("does not select backfill rows when the LLM is not configured", async () => {
    vi.mocked(isLlmConfigured).mockReturnValue(false);
    const { sql, calls } = makeSql();
    await processNewArticles(sql);
    expect(findCall(calls, "ORDER BY bf.first_seen_at")).toBeUndefined();
  });
});

describe("backfill: idempotent apply (one-off)", () => {
  const reprocessedHead = {
    id: "1", title: "Firstname Lastname met officials in Iran today.", summary: "",
    published_at: "2026-11-02T09:00:00Z", first_seen_at: "2026-11-02T09:00:00Z", source_name: "Source A",
    entities_processed_at: "2026-11-02T09:05:00Z",
  };

  function runEnded(articleEntitiesReturning: SqlRow[]) {
    vi.mocked(isLlmConfigured).mockReturnValue(true);
    vi.mocked(pollBatch).mockResolvedValue({ status: "ended", resultsUrl: "https://x/results" });
    vi.mocked(fetchBatchResults).mockResolvedValue({
      byChunk: new Map([[0, {
        candidates: new Map([[0, [{ display: "Firstname Lastname", norm: "firstname lastname", typeHint: "person" as const, layer: "llm" as const, prominence: "known" as const }]]]),
        relations: new Map(),
        topics: new Map([[0, "Iran conflict"]]),
        titlesEn: new Map([[0, "Iran talks"]]),
      }]]),
      chunkFailures: new Map(),
      inputTokens: 1,
      outputTokens: 1,
    });
    const { sql, calls } = makeMockSql((call) => {
      if (call.query.includes("FROM llm_batches")) return [{ batch_id: "b", submitted_at: new Date().toISOString(), article_ids: ["1"] }];
      if (call.query.includes("FROM articles a") && !call.query.includes("dup_group_id")) return [reprocessedHead];
      if (call.query.includes("INSERT INTO entities")) return [{ id: "7", canonical_name: "Iran" }];
      if (call.query.includes("INSERT INTO article_entities")) return articleEntitiesReturning;
      return [];
    });
    return processNewArticles(sql).then(() => calls);
  }

  afterEach(() => {
    vi.mocked(isLlmConfigured).mockReturnValue(false);
    vi.mocked(pollBatch).mockReset();
    vi.mocked(fetchBatchResults).mockReset();
  });

  it("writes topic and title_en but grows no counts when every link already existed", async () => {
    const calls = await runEnded([]);

    expect(findCall(calls, "UPDATE articles SET topic")!.values[1]).toEqual(["Iran conflict"]);
    expect(findCall(calls, "INSERT INTO article_entities")!.query).toContain("RETURNING");
    expect(findCall(calls, "INSERT INTO entity_mentions_hourly")).toBeUndefined();
    expect(findCall(calls, "INSERT INTO entity_edges")).toBeUndefined();
    expect(findCall(calls, "INSERT INTO entity_candidates")).toBeUndefined();
  });

  it("counts a mention whose link is newly created", async () => {
    const calls = await runEnded([{ article_id: "1", entity_id: "7" }]);

    expect(findCall(calls, "INSERT INTO entity_mentions_hourly")!.values[2]).toEqual([1]);
    expect(findCall(calls, "INSERT INTO entity_candidates")).toBeUndefined();
  });
});

describe("countableMentions", () => {
  const mention = (articleId: number, entityId: number) => ({
    articleId, entityId, effectiveAt: new Date("2026-11-02T09:00:00Z"), arrivalAt: new Date("2026-11-02T09:00:00Z"), sourceName: "A", sentiment: 0,
  });

  it("keeps normal articles unconditionally and reprocessed ones only for new links", () => {
    const mentions = [mention(1, 5), mention(1, 6), mention(2, 5)];
    const kept = countableMentions(mentions, new Set([1]), new Set(["1:6"]));
    expect(kept).toEqual([mention(1, 6), mention(2, 5)]);
  });
});

import { isNameLikeAlias } from "../extract-v2";
describe("isNameLikeAlias", () => {
  it("drops all-lowercase Wikidata word forms, keeps names and uncased scripts", () => {
    expect(isNameLikeAlias("cola")).toBe(false);
    expect(isNameLikeAlias("kola")).toBe(false);
    expect(isNameLikeAlias("Coca cola")).toBe(true);
    expect(isNameLikeAlias("COLA")).toBe(true);
    expect(isNameLikeAlias("קוקה קולה")).toBe(true);
  });
});

describe("buildRegistryIndex", () => {
  it("maps a merged entity's name, not its aliases, to its main, over a lower-id entity's alias", () => {
    const index = buildRegistryIndex([
      { id: "1", canonical_name: "Alexandria Ocasio", type: "person", aliases: ["AOC"], merged_into: null },
      { id: "2", canonical_name: "Alexandria Ocasio-Cortez", type: "person", aliases: [], merged_into: null },
      { id: "3", canonical_name: "AOC", type: "person", aliases: ["Ocasio-Cortez"], merged_into: "2" },
    ]);
    expect(index.get("aoc")).toEqual({ id: 2, canonicalName: "Alexandria Ocasio-Cortez", type: "person" });
    expect(index.has("ocasio-cortez")).toBe(false);
    expect(index.get("alexandria ocasio")?.id).toBe(1);
  });

  it("gives a name to the entity called by it, over a lower-id entity's alias", () => {
    const index = buildRegistryIndex([
      { id: "18", canonical_name: "France", type: "country", aliases: ["Paris", "Hexagone"], merged_into: null },
      { id: "318", canonical_name: "Paris", type: "city", aliases: [], merged_into: null },
    ]);
    expect(index.get("paris")?.id).toBe(318);
    expect(index.get("hexagone")?.id).toBe(18);
  });

  it("does not let a merged entity's aliases take other names", () => {
    const index = buildRegistryIndex([
      { id: "10", canonical_name: "Australia", type: "country", aliases: ["Commonwealth of Australia"], merged_into: null },
      { id: "987", canonical_name: "Dow", type: "financial_asset", aliases: ["Australia", "Commonwealth of Australia", "Down Under"], merged_into: "1370" },
      { id: "1370", canonical_name: "Dow Jones Industrial Average", type: "financial_asset", aliases: [], merged_into: null },
    ]);
    expect(index.get("dow")?.id).toBe(1370);
    expect(index.get("australia")?.id).toBe(10);
    expect(index.get("commonwealth of australia")?.id).toBe(10);
    expect(index.has("down under")).toBe(false);
  });

  it("lets a merged entity's name outrank another entity's name of the same key", () => {
    const index = buildRegistryIndex([
      { id: "5", canonical_name: "European", type: "region", aliases: [], merged_into: null },
      { id: "194", canonical_name: "Europe", type: "region", aliases: [], merged_into: "5" },
      { id: "900", canonical_name: "EUROPE", type: "organization", aliases: [], merged_into: null },
    ]);
    expect(index.get("europe")?.id).toBe(5);
  });

  it("skips a merged entity whose main is missing", () => {
    const index = buildRegistryIndex([
      { id: "3", canonical_name: "AOC", type: "person", aliases: [], merged_into: "2" },
    ]);
    expect(index.has("aoc")).toBe(false);
  });
});
