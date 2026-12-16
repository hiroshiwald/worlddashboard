import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Sql } from "../db";

// Every stage dependency is mocked wholesale — this file exists specifically
// to cover the fame-sweep stage's wiring (added after detect-signals), which
// deliberately deviates from every other stage's runStage abort-on-failure
// convention. It is not a general run-ingest.ts behavior suite.
vi.mock("@/lib/feed-fetcher", () => ({ fetchAllFeeds: vi.fn() }));
vi.mock("@/lib/server/db", () => ({ getSql: vi.fn() }));
vi.mock("@/lib/server/ingest-writer", () => ({ persistArticles: vi.fn(), sweepRetention: vi.fn() }));
vi.mock("@/lib/server/entity-ingest", () => ({ processNewArticles: vi.fn() }));
vi.mock("@/lib/server/settings", () => ({ getSettings: vi.fn() }));
vi.mock("@/lib/server/detectors", () => ({ runDetectors: vi.fn(), computeWarmupState: vi.fn() }));
vi.mock("@/lib/server/signal-store", () => ({ persistSignals: vi.fn() }));
vi.mock("@/lib/server/fame-sweep", () => ({ runFameSweep: vi.fn(), runCandidateFameSweep: vi.fn(), SWEEP_WALL_CLOCK_BUDGET_MS: 12000 }));
vi.mock("@/lib/server/names", () => ({ wakeSnoozed: vi.fn() }));
vi.mock("@/lib/server/feed-status", () => ({ recordFeedChecks: vi.fn() }));
vi.mock("@/lib/server/feed-repair", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/server/feed-repair")>()),
  loadFeedRepairs: vi.fn(),
}));
vi.mock("@/lib/ai/tagging", () => ({ tagUntaggedArticles: vi.fn() }));
vi.mock("@/lib/server/page-excerpt", () => ({ fillPageExcerpts: vi.fn() }));

const { fetchAllFeeds } = await import("@/lib/feed-fetcher");
const { getSql } = await import("@/lib/server/db");
const { persistArticles, sweepRetention } = await import("@/lib/server/ingest-writer");
const { processNewArticles } = await import("@/lib/server/entity-ingest");
const { getSettings } = await import("@/lib/server/settings");
const { runDetectors, computeWarmupState } = await import("@/lib/server/detectors");
const { persistSignals } = await import("@/lib/server/signal-store");
const { runFameSweep, runCandidateFameSweep } = await import("@/lib/server/fame-sweep");
const { wakeSnoozed } = await import("@/lib/server/names");
const { recordFeedChecks } = await import("@/lib/server/feed-status");
const { loadFeedRepairs } = await import("@/lib/server/feed-repair");
const { tagUntaggedArticles } = await import("@/lib/ai/tagging");
const { fillPageExcerpts } = await import("@/lib/server/page-excerpt");
const { runIngest } = await import("../run-ingest");

const FAKE_SETTINGS = { surprise_k: 3, dismiss_cooldown_hours: 72, brief_max_blocks: 10, warmup_days: 7, llm_monthly_budget_usd: 5, activity_paused: 0, activity_paused_since: 0 };

const ENTITY_STATS = {
  articlesProcessed: 0, mentionsWritten: 0, newEntities: 0, candidatesTouched: 0,
  llm: {
    used: false, articles: 0, monthCostUsd: 0,
    batch: { submittedArticles: 0, retrievedArticles: 0, pendingAgeMinutes: null },
    failureReasons: {},
  },
  entities: { autoAccepted: 0, trackedViaMaker: 0 }, relations: { written: 0 }, backfill: { submitted: 0, remaining: 0 },
};

beforeEach(() => {
  vi.mocked(fetchAllFeeds).mockResolvedValue({ items: [], feedsAttempted: 10, feedsSucceeded: 10, relayConfigured: false, feedDiagnostics: [] });
  vi.mocked(getSql).mockReturnValue((async () => []) as unknown as Sql);
  vi.mocked(persistArticles).mockResolvedValue({ inserted: 0, duplicates: 0 });
  vi.mocked(sweepRetention).mockResolvedValue({ expired: 0 });
  vi.mocked(processNewArticles).mockResolvedValue(ENTITY_STATS);
  vi.mocked(getSettings).mockResolvedValue(FAKE_SETTINGS);
  vi.mocked(runDetectors).mockResolvedValue([]);
  vi.mocked(computeWarmupState).mockReturnValue({ active: false, daysRemaining: 0 });
  vi.mocked(persistSignals).mockResolvedValue({ created: 0, refreshed: 0, suppressed: 0, purged: 0, expired: 0 });
  vi.mocked(runFameSweep).mockResolvedValue({ checked: 0, succeeded: 0, failed: 0, failureReasons: {} });
  vi.mocked(runCandidateFameSweep).mockReset().mockResolvedValue({ checked: 2, succeeded: 2, failed: 0, failureReasons: {} });
  vi.mocked(wakeSnoozed).mockResolvedValue(0);
  vi.mocked(recordFeedChecks).mockReset().mockResolvedValue(0);
  vi.mocked(loadFeedRepairs).mockReset().mockResolvedValue(new Map());
  vi.mocked(tagUntaggedArticles).mockReset().mockResolvedValue(0);
  vi.mocked(fillPageExcerpts).mockReset().mockResolvedValue({ read: 0, failed: 0 });
});

describe("runIngest: read-excerpts stage", () => {
  it("reads post openings after the articles are written and before names are extracted", async () => {
    const order: string[] = [];
    vi.mocked(persistArticles).mockImplementation(async () => { order.push("persist"); return { inserted: 0, duplicates: 0 }; });
    vi.mocked(fillPageExcerpts).mockImplementation(async () => { order.push("excerpts"); return { read: 2, failed: 1 }; });
    vi.mocked(processNewArticles).mockImplementation(async () => { order.push("entities"); return ENTITY_STATS; });
    const result = await runIngest();
    expect(order).toEqual(["persist", "excerpts", "entities"]);
    expect(result.body.excerpts).toEqual({ read: 2, failed: 1 });
  });

  it("a failure logs loudly and does not abort the run", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(fillPageExcerpts).mockRejectedValue(new Error('column "page_excerpt" does not exist'));
    const result = await runIngest();
    expect(result.status).toBe(200);
    expect(result.body.excerpts).toBeNull();
    expect(processNewArticles).toHaveBeenCalled();
    expect(error.mock.calls[0][0]).toMatch(/read-excerpts/);
    error.mockRestore();
  });
});

describe("runIngest: tag-ai stage", () => {
  it("tags one batch after the articles are written and reports the count", async () => {
    const order: string[] = [];
    vi.mocked(persistArticles).mockImplementation(async () => { order.push("persist"); return { inserted: 0, duplicates: 0 }; });
    vi.mocked(tagUntaggedArticles).mockImplementation(async () => { order.push("tag"); return 2000; });
    const result = await runIngest();
    expect(order).toEqual(["persist", "tag"]);
    expect(result.body.aiTagged).toBe(2000);
  });

  it("a failure logs loudly and does not abort the run", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(tagUntaggedArticles).mockRejectedValue(new Error('column "is_ai" does not exist'));
    const result = await runIngest();
    expect(result.status).toBe(200);
    expect(result.body.aiTagged).toBeNull();
    expect(processNewArticles).toHaveBeenCalled();
    expect(error.mock.calls[0][0]).toMatch(/tag-ai/);
    error.mockRestore();
  });
});

describe("runIngest: load-feed-repairs stage", () => {
  const REPAIR = { hold: null, searchedAt: null, searchNote: null, approvedAt: "2026-12-12T00:00:00.000Z" };

  it("fetches the address the admin approved and skips a feed turned off", async () => {
    const all = (await import("../run-ingest")).loadSources();
    const [first, second] = all;
    vi.mocked(loadFeedRepairs).mockResolvedValue(new Map([
      [first.name, { ...REPAIR, url: "https://new.example/rss", replaces: first.url }],
      [second.name, { ...REPAIR, url: null, replaces: null, hold: "off" as const }],
    ]));
    await runIngest();
    const fetched = vi.mocked(fetchAllFeeds).mock.lastCall![0];
    expect(fetched).toHaveLength(all.length - 1);
    expect(fetched[0]).toMatchObject({ name: first.name, url: "https://new.example/rss" });
    expect(fetched.some((s) => s.name === second.name)).toBe(false);
  });

  it("stamps the checks with the time the run read the decisions, not the time the fetch ended", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-12T10:00:00Z"));
    vi.mocked(fetchAllFeeds).mockImplementation(async () => {
      vi.setSystemTime(new Date("2026-12-12T10:00:25Z")); // the fetch takes 25 s
      return { items: [], feedsAttempted: 0, feedsSucceeded: 0, relayConfigured: false, feedDiagnostics: [] };
    });
    await runIngest();
    vi.useRealTimers();
    expect(vi.mocked(recordFeedChecks).mock.lastCall![2]).toEqual(new Date("2026-12-12T10:00:00Z"));
  });

  it("a failure logs loudly and fetches the addresses in sources-data.json", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(loadFeedRepairs).mockRejectedValue(new Error('relation "feed_repairs" does not exist'));
    const result = await runIngest();
    expect(result.status).toBe(200);
    expect(vi.mocked(fetchAllFeeds).mock.lastCall![0]).toEqual((await import("../run-ingest")).loadSources());
    expect(error.mock.calls[0][0]).toMatch(/load-feed-repairs/);
    error.mockRestore();
  });
});

describe("runIngest: record-feed-checks stage", () => {
  it("records the fetch diagnostics before the articles are written", async () => {
    const diagnostics = [{ sourceName: "A", sourceUrl: "u", phase: "failed" as const, durationMs: 1, error: "HTTP 403" }];
    vi.mocked(fetchAllFeeds).mockResolvedValue({ items: [], feedsAttempted: 1, feedsSucceeded: 0, relayConfigured: false, feedDiagnostics: diagnostics });
    const order: string[] = [];
    vi.mocked(recordFeedChecks).mockImplementation(async () => { order.push("checks"); return 1; });
    vi.mocked(persistArticles).mockImplementation(async () => { order.push("persist"); return { inserted: 0, duplicates: 0 }; });
    const result = await runIngest();
    expect(vi.mocked(recordFeedChecks).mock.calls[0][1]).toBe(diagnostics);
    expect(order).toEqual(["checks", "persist"]);
    expect(result.body.feedChecks).toBe(1);
  });

  it("a failure logs loudly and does not abort the run", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(recordFeedChecks).mockRejectedValue(new Error('relation "feed_checks_daily" does not exist'));
    const result = await runIngest();
    expect(result.status).toBe(200);
    expect(result.body.feedChecks).toBeNull();
    expect(persistArticles).toHaveBeenCalled();
    expect(error.mock.calls[0][0]).toMatch(/record-feed-checks/);
  });
});

describe("runIngest: wake-snoozed stage", () => {
  it("runs after process-entities and reports the names woken", async () => {
    const order: string[] = [];
    vi.mocked(processNewArticles).mockImplementation(async () => {
      order.push("entities");
      return ENTITY_STATS;
    });
    vi.mocked(wakeSnoozed).mockImplementation(async () => {
      order.push("wake");
      return 2;
    });
    const result = await runIngest();
    expect(order).toEqual(["entities", "wake"]);
    expect(result.body.snoozeWoken).toBe(2);
  });

  it("names the stage when it fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(wakeSnoozed).mockRejectedValue(new Error("db down"));
    const result = await runIngest();
    expect(result.status).toBe(500);
    expect(result.body.stage).toBe("wake-snoozed");
  });
});

describe("runIngest: fame sweep stage", () => {
  it("includes fameSweep stats in the response body on success, running after the signals stage", async () => {
    const order: string[] = [];
    vi.mocked(persistSignals).mockImplementation(async () => {
      order.push("signals");
      return { created: 0, refreshed: 0, suppressed: 0, purged: 0, expired: 0 };
    });
    vi.mocked(runFameSweep).mockImplementation(async () => {
      order.push("fame-sweep");
      return { checked: 5, succeeded: 4, failed: 1, failureReasons: { search_http_403: 1 } };
    });

    const result = await runIngest();

    expect(result.status).toBe(200);
    // The failureReasons tally must reach the ingest response body — this is
    // the diagnostic the 24h 100%-failure incident lacked (see DEVLOG): with
    // Vercel's runtime logs gone after an hour, this JSON body (surfaced in
    // the GitHub Actions job log) is the only durable record of *why* a
    // sweep failed, not just that it did.
    expect(result.body.fameSweep).toEqual({ checked: 5, succeeded: 4, failed: 1, failureReasons: { search_http_403: 1 } });
    expect(order).toEqual(["signals", "fame-sweep"]);
  });

  it("an aborted (rate-limited) sweep's marker also reaches the ingest response body", async () => {
    vi.mocked(runFameSweep).mockResolvedValue({
      checked: 3,
      succeeded: 0,
      failed: 3,
      failureReasons: { search_http_429: 3 },
      abortedReason: "rate_limited",
    });

    const result = await runIngest();

    expect(result.status).toBe(200);
    expect(result.body.fameSweep).toMatchObject({ abortedReason: "rate_limited" });
  });

  it("a fame-sweep failure logs loudly and does not abort the run — other stages' counts still return with status 200", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(runFameSweep).mockRejectedValue(new Error("wikidata connection reset"));

    const result = await runIngest();

    expect(result.status).toBe(200);
    expect(result.body.fameSweep).toBeNull();
    expect(result.body.signals).toBeDefined();
    expect(result.body.warmup).toBeDefined();
    expect(consoleError).toHaveBeenCalledWith(expect.stringContaining("fame-sweep"), expect.any(Error));
    consoleError.mockRestore();
  });

  it("runs the candidate fame check after the entity sweep with the same deadline", async () => {
    const result = await runIngest();
    expect(result.body.candidateFame).toEqual({ checked: 2, succeeded: 2, failed: 0, failureReasons: {} });
    const entityDeadline = vi.mocked(runFameSweep).mock.lastCall![2];
    expect(vi.mocked(runCandidateFameSweep).mock.lastCall![2]).toBe(entityDeadline);
  });

  it("skips the candidate fame check when the entity sweep was rate limited", async () => {
    vi.mocked(runFameSweep).mockResolvedValue({ checked: 1, succeeded: 0, failed: 1, failureReasons: {}, abortedReason: "rate_limited" });
    const result = await runIngest();
    expect(result.body.candidateFame).toBeNull();
    expect(runCandidateFameSweep).not.toHaveBeenCalled();
  });

  it("a candidate fame failure logs loudly and does not abort the run", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(runCandidateFameSweep).mockRejectedValue(new Error("down"));
    const result = await runIngest();
    expect(result.status).toBe(200);
    expect(result.body.candidateFame).toBeNull();
    expect(consoleError).toHaveBeenCalledWith(expect.stringContaining("candidate-fame"), expect.any(Error));
    consoleError.mockRestore();
  });

  it("a fame-sweep failure does not prevent compute-warmup from still running afterward", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(runFameSweep).mockRejectedValue(new Error("down"));
    const result = await runIngest();
    expect(result.body.warmup).toEqual({ active: false, daysRemaining: 0 });
  });
});

describe("runIngest: signals stats (purged/expired observability)", () => {
  it("passes sweepRetention's expired count through to persistSignals, and the result lands in body.signals", async () => {
    vi.mocked(sweepRetention).mockResolvedValue({ expired: 4 });
    vi.mocked(persistSignals).mockResolvedValue({ created: 0, refreshed: 0, suppressed: 0, purged: 2, expired: 4 });

    const result = await runIngest();

    expect(persistSignals).toHaveBeenCalledWith(expect.anything(), [], FAKE_SETTINGS, 4);
    expect(result.body.signals).toEqual({ created: 0, refreshed: 0, suppressed: 0, purged: 2, expired: 4 });
  });

  it("defaults the expired count to 0 when sweepRetention resolves to undefined (a bare-mock consumer)", async () => {
    vi.mocked(sweepRetention).mockResolvedValue(undefined as never);

    await runIngest();

    expect(persistSignals).toHaveBeenCalledWith(expect.anything(), [], FAKE_SETTINGS, 0);
  });
});

describe("runIngest: operator off switch", () => {
  it("returns paused and touches no feed, LLM, Wikipedia or DB writer when activity_paused is 1", async () => {
    vi.mocked(getSettings).mockResolvedValue({ ...FAKE_SETTINGS, activity_paused: 1, activity_paused_since: 123 });
    vi.mocked(fetchAllFeeds).mockClear();
    vi.mocked(processNewArticles).mockClear();
    vi.mocked(runFameSweep).mockClear();
    vi.mocked(persistArticles).mockClear();

    const result = await runIngest();

    expect(result).toEqual({ status: 200, body: { paused: true, since: 123 } });
    expect(fetchAllFeeds).not.toHaveBeenCalled();
    expect(processNewArticles).not.toHaveBeenCalled();
    expect(runFameSweep).not.toHaveBeenCalled();
    expect(persistArticles).not.toHaveBeenCalled();
  });

  it("fails closed when the settings read throws", async () => {
    vi.mocked(getSettings).mockRejectedValueOnce(new Error("db down"));
    vi.mocked(fetchAllFeeds).mockClear();
    vi.spyOn(console, "error").mockImplementation(() => {});

    const result = await runIngest();

    expect(result.status).toBe(500);
    expect(result.body.stage).toBe("check-paused");
    expect(fetchAllFeeds).not.toHaveBeenCalled();
  });
});

describe("runIngest: unrelated stages still abort the run on failure (pre-existing convention, unchanged)", () => {
  it("a persist-articles failure still 500s the whole run, unlike a fame-sweep failure", async () => {
    vi.mocked(persistArticles).mockRejectedValue(new Error("db down"));
    const result = await runIngest();
    expect(result.status).toBe(500);
    expect(result.body.stage).toBe("persist-articles");
  });
});
