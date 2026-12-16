import sourcesData from "@/lib/sources-data.json";
import { fetchAllFeeds, CacheEntry } from "@/lib/feed-fetcher";
import { SourceMeta } from "@/lib/types";
import { getSql, Sql } from "@/lib/server/db";
import { persistArticles, sweepRetention } from "@/lib/server/ingest-writer";
import { processNewArticles } from "@/lib/server/entity-ingest";
import { getSettings } from "@/lib/server/settings";
import { runDetectors, computeWarmupState, WarmupState } from "@/lib/server/detectors";
import { persistSignals } from "@/lib/server/signal-store";
import { runFameSweep, runCandidateFameSweep, FameSweepStats, SWEEP_WALL_CLOCK_BUDGET_MS } from "@/lib/server/fame-sweep";
import { wakeSnoozed } from "@/lib/server/names";
import { recordFeedChecks } from "@/lib/server/feed-status";
import { applyFeedRepairs, loadFeedRepairs } from "@/lib/server/feed-repair";
import { tagUntaggedArticles } from "@/lib/ai/tagging";
import { fillPageExcerpts } from "@/lib/server/page-excerpt";
import type { FeedDiagnostic } from "@/lib/types";

const ingestCache = new Map<string, CacheEntry>();

export function loadSources(): SourceMeta[] {
  return sourcesData.map((s) => ({
    name: s.name,
    category: s.category,
    tier: s.tier,
    url: s.url,
    type: s.type,
    altUrl: (s as Record<string, unknown>).altUrl as string | undefined,
    site: (s as Record<string, unknown>).site as string | undefined,
  }));
}

class IngestStageError extends Error {
  constructor(public readonly stage: string, public readonly cause: unknown) {
    super(`Ingest stage "${stage}" failed`);
  }
}

async function runStage<T>(stage: string, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    throw new IngestStageError(stage, err);
  }
}

// Duplicated from detectors.ts's private getSystemEpoch (deliberately not
// exported, to keep this module decoupled from detector internals) — the
// same system epoch anchors both.
async function getSystemEpoch(sql: Sql): Promise<Date | null> {
  const rows = await sql`SELECT MIN(first_seen_at) AS min_first_seen FROM articles`;
  const value = rows[0]?.min_first_seen;
  if (value == null) return null;
  return value instanceof Date ? value : new Date(value as string);
}

async function getIngestWarmupState(sql: Sql): Promise<WarmupState> {
  const [settings, epoch] = await Promise.all([getSettings(sql), getSystemEpoch(sql)]);
  return computeWarmupState(epoch, settings.warmup_days, new Date());
}

// Deliberately NOT run through runStage: per FABLE-ROADMAP.md §14, the fame
// layer is a pure enrichment that ingest must never depend on, so unlike
// every other stage a sweep failure logs loudly and lets the run finish
// (200, with fameSweep:null) instead of aborting it.
async function runFameSweepStage(sql: Sql, deadline: number): Promise<FameSweepStats | null> {
  try {
    return await runFameSweep(sql, new Date(), deadline);
  } catch (err) {
    console.error('[ingest] stage "fame-sweep" failed (non-fatal, continuing)', err);
    return null;
  }
}

// The candidate fame check (docs/entities-spec.md 2.3 item 2) follows the
// same non-fatal rule. It shares the entity sweep's deadline, so the two
// together stay inside one sweep budget, and it skips a run that Wikimedia
// already refused with a rate limit.
async function runCandidateFameStage(sql: Sql, entitySweep: FameSweepStats | null, deadline: number): Promise<FameSweepStats | null> {
  if (entitySweep !== null && entitySweep.abortedReason === "rate_limited") return null;
  try {
    return await runCandidateFameSweep(sql, new Date(), deadline);
  } catch (err) {
    console.error('[ingest] stage "candidate-fame" failed (non-fatal, continuing)', err);
    return null;
  }
}

// Non-fatal: without the admin's feed decisions (Status tab) the run still
// collects, from the addresses in sources-data.json.
async function loadIngestSources(sql: Sql): Promise<SourceMeta[]> {
  const sources = loadSources();
  try {
    return applyFeedRepairs(sources, await loadFeedRepairs(sql));
  } catch (err) {
    console.error('[ingest] stage "load-feed-repairs" failed (non-fatal, continuing)', err);
    return sources;
  }
}

// Non-fatal like the fame sweep: the Status tab is a view of ingest, so a
// failed write of fetch results must not stop the collection itself.
async function recordFeedChecksStage(sql: Sql, diagnostics: FeedDiagnostic[], checkedAt: Date): Promise<number | null> {
  try {
    return await recordFeedChecks(sql, diagnostics, checkedAt);
  } catch (err) {
    console.error('[ingest] stage "record-feed-checks" failed (non-fatal, continuing)', err);
    return null;
  }
}

// Non-fatal like the fame sweep: AI tags only feed the AI scope, so a failed
// batch must not stop the collection. New articles are tagged on insert
// (ingest-writer.ts); this tags one bounded batch of older, untagged rows.
async function tagArticlesStage(sql: Sql): Promise<number | null> {
  try {
    return await tagUntaggedArticles(sql, new Date());
  } catch (err) {
    console.error('[ingest] stage "tag-ai" failed (non-fatal, continuing)', err);
    return null;
  }
}

// Non-fatal: without the opening text the LLM reads the title only, as it
// did before this stage existed. Runs before process-entities so this run's
// new posts carry their text into the batch.
async function readExcerptsStage(sql: Sql): Promise<{ read: number; failed: number } | null> {
  try {
    return await fillPageExcerpts(sql);
  } catch (err) {
    console.error('[ingest] stage "read-excerpts" failed (non-fatal, continuing)', err);
    return null;
  }
}

export interface IngestResult {
  status: number;
  body: Record<string, unknown>;
}

// Every stage is wrapped so a mid-pipeline throw is attributable: the
// result names which stage failed and includes whatever counts prior
// stages already produced, instead of a generic failure that can't
// distinguish a feed-fetch outage from an entity-step bug. Callers (both
// /api/ingest and /api/tick) turn this into a NextResponse themselves, so
// this stays a plain data result rather than importing next/server.
/** Processor time the whole process used since `start`, in ms. Vercel can
 * serve other requests on the same instance during a run, so this is an
 * upper bound on the run's own Active CPU. */
function cpuMsSince(start: NodeJS.CpuUsage): number {
  const used = process.cpuUsage(start);
  return Math.round((used.user + used.system) / 1000);
}

export async function runIngest(): Promise<IngestResult> {
  const start = Date.now();
  const cpuStart = process.cpuUsage();
  const counts: Record<string, unknown> = {};

  try {
    // Operator off switch. Checked first so a paused run makes no feed fetch,
    // no LLM submit/poll and no Wikipedia call. Every caller (/api/ingest,
    // /api/tick) goes through here. A failed read aborts the run (fail closed).
    const settings = await runStage("check-paused", () => getSettings(getSql()));
    if (settings.activity_paused === 1) {
      return { status: 200, body: { paused: true, since: settings.activity_paused_since } };
    }

    const sql = getSql();
    // The checks carry the time the run read the admin's decisions, so an
    // approval made while the run fetches still counts as not yet checked.
    const checkedAt = new Date();
    const sources = await loadIngestSources(sql);
    const { items, feedsAttempted, feedsSucceeded, feedDiagnostics } = await runStage("fetch-feeds", () =>
      fetchAllFeeds(sources, ingestCache),
    );
    counts.feedsSucceeded = feedsSucceeded;
    counts.feedsAttempted = feedsAttempted;

    counts.feedChecks = await recordFeedChecksStage(sql, feedDiagnostics, checkedAt);
    const { inserted, duplicates } = await runStage("persist-articles", () => persistArticles(sql, items));
    counts.inserted = inserted;
    counts.duplicates = duplicates;
    counts.aiTagged = await tagArticlesStage(sql);

    const retentionResult = await runStage("sweep-retention", () => sweepRetention(sql));
    counts.excerpts = await readExcerptsStage(sql);
    const entityStats = await runStage("process-entities", () => processNewArticles(sql));
    counts.entities = entityStats;
    counts.llm = entityStats.llm;
    counts.snoozeWoken = await runStage("wake-snoozed", () => wakeSnoozed(sql, new Date()));
    counts.signals = await runStage("detect-signals", async () => {
      const settings = await getSettings(sql);
      const candidates = await runDetectors(sql, settings);
      return persistSignals(sql, candidates, settings, retentionResult?.expired ?? 0);
    });
    const fameDeadline = Date.now() + SWEEP_WALL_CLOCK_BUDGET_MS;
    const fameSweep = await runFameSweepStage(sql, fameDeadline);
    counts.fameSweep = fameSweep;
    counts.candidateFame = await runCandidateFameStage(sql, fameSweep, fameDeadline);
    counts.warmup = await runStage("compute-warmup", () => getIngestWarmupState(sql));

    return { status: 200, body: { ...counts, tookMs: Date.now() - start, cpuMs: cpuMsSince(cpuStart) } };
  } catch (err) {
    const stage = err instanceof IngestStageError ? err.stage : "unknown";
    const cause = err instanceof IngestStageError ? err.cause : err;
    console.error(`[ingest] stage "${stage}" failed`, cause);
    return { status: 500, body: { error: "Ingest failed", stage, ...counts } };
  }
}
