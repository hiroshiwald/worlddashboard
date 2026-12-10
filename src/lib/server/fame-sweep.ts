import type { Sql, SqlRow } from "./db";
import { lookupWikidataFame, lookupFameFromMatch, resolveNamesBatch, EntityDetails } from "./wikidata";
import { computeWikiFameVerdict } from "./fame";
import { normalizeName } from "./extract-v2";
import { COUNTRY_DICT, ORG_DICT, REGION_DICT, DictEntry } from "../entity-dictionaries";
import { fold, passesReviewBasics } from "./names";

const BATCH_LIMIT = 40;
const CHUNK_SIZE = 3;
const MAX_ALIASES = 24;
const UNKNOWN_RETRY_HOURS = 6;
const MAX_EXCEPTION_MESSAGE_LEN = 160;
const MAX_EXCEPTION_SAMPLES = 3;
// Wall-clock budget for one whole sweep tick — mirrors entity-ingest.ts's
// LLM_TIME_BUDGET_MS pattern: checked between chunks of CHUNK_SIZE entities
// (LLM batches there), never pre-empting a chunk already in flight — the
// same convention as before, one level up from per-entity to per-chunk.
// Ceiling math: this budget (12s) plus one in-flight chunk's worst case —
// bounded by its slowest entity, since a chunk's entities run concurrently
// rather than stacked, so up to 3 sequential Wikidata calls at 4s timeout
// each (12s) — is ~24s absolute worst, ~4s more than the previous
// 8s-budget/20s-worst ceiling. runFameSweep's one upfront resolveNamesBatch
// call (before the chunk loop, so not itself deadline-gated — same
// unaccounted-for-but-bounded treatment as selectSweepBatch's own query
// time) adds up to one more 4s-timeout call on top, ~28s absolute worst.
// Still safely inside Vercel's 60s function ceiling alongside ingest's other
// budgets (FABLE-ROADMAP.md §14b): the LLM extraction stage's own timeout
// plus feed fetch/persist/detect-signals all share that same 60s invocation.
export const SWEEP_WALL_CLOCK_BUDGET_MS = 12000;

const ALL_DICT_ENTRIES: DictEntry[] = [...COUNTRY_DICT, ...ORG_DICT, ...REGION_DICT];

function toStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.map(String) : [];
}

/** The minimal shape one fame check needs — a tracked entity's id, name, and
 * current aliases. Shared by the batch sweep below and the candidates
 * route's inline single-entity check after an accept. */
export interface FameCheckEntity {
  id: number;
  canonicalName: string;
  aliases: string[];
  /** Names the owner said are not this entity: never merged back in. */
  notAliases: string[];
}

function parseSweepCandidateRow(row: SqlRow): FameCheckEntity {
  return {
    id: Number(row.id),
    canonicalName: String(row.canonical_name),
    aliases: toStringArray(row.aliases),
    notAliases: toStringArray(row.not_aliases),
  };
}

/** Tracked entities needing a (re)check: fame='unknown' means never checked
 * or the last attempt failed (a transient lookup failure — see
 * checkAndWriteEntityFame); a failed attempt retries after
 * UNKNOWN_RETRY_HOURS (6h) — frequent enough to converge a
 * transient-failure pool in about a day, infrequent enough to stay polite
 * to Wikimedia for an entity that keeps failing. fame='not_famous' checked
 * >30 days ago (a rising entity can graduate to famous). fame='famous' is
 * permanent and never appears here. fame_locked=true (a human verdict via
 * PATCH /api/entities/[id] — migrations/007) is excluded regardless of
 * which branch would otherwise match, since a human correction must never
 * be silently overwritten by the automated sweep. Never-checked entities
 * sort first, then newest first_seen_at — both the freshest unchecked
 * arrivals and, within the recheck group, the newest entities are
 * prioritized over older ones once the batch is capped at 40. */
async function selectSweepBatch(sql: Sql): Promise<FameCheckEntity[]> {
  const rows = await sql`
    SELECT id, canonical_name, aliases, not_aliases
    FROM entities
    WHERE status = 'tracked'
      AND fame_locked = false
      AND (
        (fame = 'unknown' AND (fame_checked_at IS NULL OR fame_checked_at < now() - make_interval(hours => ${UNKNOWN_RETRY_HOURS}::int)))
        OR (fame = 'not_famous' AND fame_checked_at < now() - INTERVAL '30 days')
      )
    ORDER BY (fame_checked_at IS NULL) DESC, first_seen_at DESC
    LIMIT ${BATCH_LIMIT}
  `;
  return rows.map(parseSweepCandidateRow);
}

/** The DictEntry whose name matches this canonical name, if any — the same
 * name-only match the dictionary fame prong (fame.ts's isDictionaryFamous)
 * uses, just against the entry's own name field rather than membership. */
function findDictionaryAliases(canonicalName: string): string[] {
  const norm = normalizeName(canonicalName);
  const entry = ALL_DICT_ENTRIES.find((e) => normalizeName(e.name) === norm);
  return entry?.aliases ?? [];
}

/** existing ∪ Wikidata labels/aliases ∪ matching seeded-dictionary aliases,
 * deduped via normalizeName. Existing aliases are NEVER dropped — the cap
 * of 24 only bounds how many NEW aliases this merge appends, so an entity
 * that already has 24+ keeps them all. The dictionary lookup is pure and
 * free, so it applies even when wikidataAliases is empty (a failed or
 * no-match lookup) — this alone is the fix for e.g. Ukraine lacking
 * "Kyiv"/"Kiev" (entity-ingest.ts's upsertNewEntities inserts every new
 * entity with an empty aliases array). A name in notAliases is never added. */
export function mergeAliases(existing: string[], wikidataAliases: string[], canonicalName: string, notAliases: string[]): string[] {
  const merged = [...existing];
  const seen = new Set([...existing, ...notAliases].map(normalizeName));
  seen.add(normalizeName(canonicalName)); // never add an alias identical to the canonical name itself
  const budget = Math.max(0, MAX_ALIASES - merged.length);

  let added = 0;
  for (const candidate of [...wikidataAliases, ...findDictionaryAliases(canonicalName)]) {
    if (added >= budget) break;
    const key = normalizeName(candidate);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    merged.push(candidate);
    added += 1;
  }
  return merged;
}

async function writeFailure(sql: Sql, entityId: number, aliases: string[]): Promise<void> {
  await sql`UPDATE entities SET fame_checked_at = now(), aliases = ${aliases} WHERE id = ${entityId}`;
}

async function writeSuccess(
  sql: Sql,
  entityId: number,
  aliases: string[],
  fame: "not_famous" | "famous",
  wikiTitle: string | null,
  sitelinks: number,
  medianMonthlyPageviews: number,
): Promise<void> {
  await sql`
    UPDATE entities
    SET fame = ${fame}, wiki_title = ${wikiTitle}, wiki_sitelinks = ${sitelinks},
        wiki_pageviews_monthly = ${medianMonthlyPageviews}, fame_checked_at = now(), aliases = ${aliases}
    WHERE id = ${entityId}
  `;
}

/** Minimal rescue write for an entity whose check threw — stamps
 * fame_checked_at ONLY, never touching fame/aliases/wiki_* columns. Whatever
 * threw (bad data, a transient DB blip) might throw again on a fuller write,
 * so this is deliberately the smallest possible query. If THIS throws too,
 * it propagates — that means the database itself is down, which the sweep
 * must abort on rather than spin through. */
async function writeRescueStamp(sql: Sql, entityId: number): Promise<void> {
  await sql`UPDATE entities SET fame_checked_at = now() WHERE id = ${entityId}`;
}

// A thrown error's message can quote the connection string the Neon driver
// was using — DATABASE_URL, password and all. Anything derived from it
// travels into FameSweepStats, then the ingest endpoint's JSON response,
// then a PUBLIC repository's Actions log, so every URL-shaped substring is
// redacted before it goes anywhere. Deliberately blunt: over-redacting a
// harmless api.wikidata.org URL costs nothing, under-redacting once leaks a
// production credential permanently.
function redactSecrets(text: string): string {
  return text.replace(/\b[a-z][a-z0-9+.-]*:\/\/\S+/gi, "<redacted-url>");
}

/** A caught exception as a bounded, secret-safe pair: a LOW-CARDINALITY
 * reason key (the error's own name, so 34 identical crashes tally as one
 * row rather than 34 unique ones) plus one sanitized, length-capped sample
 * message. The plain "unexpected_exception" tag this replaces proved
 * useless in a real incident — it said an exception happened, never which,
 * and the console line carrying the detail expired with Vercel's one-hour
 * log retention before anyone could read it. Pure, so the redaction and the
 * caps are directly testable. */
export function describeException(err: unknown): { reason: string; sample: string } {
  const rawName = err instanceof Error && err.name ? err.name : typeof err;
  const name = rawName.replace(/[^A-Za-z0-9_]/g, "").slice(0, 40) || "Unknown";
  const rawMessage = err instanceof Error ? err.message : String(err);
  const message = redactSecrets(rawMessage).slice(0, MAX_EXCEPTION_MESSAGE_LEN);
  return { reason: `exception_${name}`, sample: `${name}: ${message}` };
}

export type FameCheckOutcome =
  | { outcome: "success" }
  | { outcome: "failure"; reason: string; sample?: string };

/** One entity's lookup + write — shared by runFameSweep's batch loop and
 * the candidates route's inline post-accept check. `batchMatch`, when
 * given, is a name this tick's one resolveNamesBatch call already resolved
 * — the search+entities requests are skipped entirely and only the
 * per-article pageviews call remains (see lookupFameFromMatch). Never
 * throws for an entity-scoped problem: a RETURNED lookup failure writes
 * ONLY fame_checked_at (plus the alias merge, which never depends on the
 * network) — fame itself stays whatever it already was ('unknown' stays
 * unknown) — and its specific reason string comes back to the caller for
 * runFameSweep's failureReasons tally and rate-limit circuit breaker.
 * Anything that THROWS instead — a transient DB-query failure, response
 * parsing, the verdict, the alias merge, or the write itself — is caught
 * here and degrades the same way: one loud log line identifying the entity
 * and the error, then the same fame_checked_at-only rescue write, tagged
 * with describeException's `exception_<ErrorName>` reason and a sanitized
 * sample message (it's not a Wikidata signal, so it never trips the circuit
 * breaker). Either path advances fame_checked_at so the retry queue rotates
 * to the next-due entity instead
 * of head-of-line blocking on one that keeps failing — and, since every
 * per-entity path now resolves instead of rejecting, a chunk's Promise.all
 * can never take the whole sweep down with it. Only the rescue write itself
 * throwing propagates out (see writeRescueStamp) — an infrastructure-wide
 * failure should still abort the sweep loudly rather than be swallowed
 * here. */
export async function checkAndWriteEntityFame(
  sql: Sql,
  entity: FameCheckEntity,
  now: Date = new Date(),
  batchMatch?: EntityDetails,
): Promise<FameCheckOutcome> {
  try {
    const result = batchMatch ? await lookupFameFromMatch(batchMatch, now) : await lookupWikidataFame(entity.canonicalName, now);
    const wikidataAliases = result.ok ? result.lookup.aliases : [];
    const aliases = mergeAliases(entity.aliases, wikidataAliases, entity.canonicalName, entity.notAliases);

    if (!result.ok) {
      await writeFailure(sql, entity.id, aliases);
      return { outcome: "failure", reason: result.reason };
    }

    const fame = computeWikiFameVerdict({
      matched: result.lookup.matched,
      sitelinks: result.lookup.sitelinks,
      medianMonthlyPageviews: result.lookup.medianMonthlyPageviews,
    });
    // wiki_title/wiki_sitelinks are stored whenever a match occurred,
    // regardless of the computed verdict — a wrong match (name collision with
    // someone famous) must stay visible and human-correctable later.
    await writeSuccess(sql, entity.id, aliases, fame, result.lookup.wikiTitle, result.lookup.sitelinks, result.lookup.medianMonthlyPageviews);
    return { outcome: "success" };
  } catch (err) {
    const { reason, sample } = describeException(err);
    console.error(`[fame-sweep] entity check threw id=${entity.id} name=${JSON.stringify(entity.canonicalName)}`, err);
    await writeRescueStamp(sql, entity.id);
    return { outcome: "failure", reason, sample };
  }
}

export interface FameSweepStats {
  checked: number;
  succeeded: number;
  failed: number;
  /** reason string (see wikidata.ts's fetchFailureReason) -> count, across
   * every failure this run — the diagnostic this module lacked during the
   * 24h 100%-failure incident (see DEVLOG): this is what actually lands in
   * the ingest endpoint's JSON response and, from there, the GitHub Actions
   * job log, since Vercel's own runtime logs only retain for an hour. */
  failureReasons: Record<string, number>;
  /** Up to MAX_EXCEPTION_SAMPLES distinct sanitized exception messages (see
   * describeException), present only when something actually threw. The
   * reason keys above say WHICH error class and how often; these say what it
   * said. Capped so one pathological error can't flood the ingest response,
   * and redacted so a driver error quoting DATABASE_URL can't leak a
   * credential into a public Actions log. */
  exceptionSamples?: string[];
  /** Present only when the circuit breaker (see runFameSweep) cut a run
   * short after a 429/403 — currently always "rate_limited". */
  abortedReason?: string;
}

function chunkItems<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) chunks.push(items.slice(i, i + size));
  return chunks;
}

function tallyOutcomes(outcomes: FameCheckOutcome[]): FameSweepStats {
  const stats: FameSweepStats = { checked: 0, succeeded: 0, failed: 0, failureReasons: {} };
  const samples = new Set<string>();
  for (const outcome of outcomes) {
    stats.checked += 1;
    if (outcome.outcome === "success") {
      stats.succeeded += 1;
      continue;
    }
    stats.failed += 1;
    stats.failureReasons[outcome.reason] = (stats.failureReasons[outcome.reason] ?? 0) + 1;
    // Distinct messages only, and only while under the cap — 34 copies of
    // one crash should cost one line, not 34.
    if (outcome.sample && samples.size < MAX_EXCEPTION_SAMPLES) samples.add(outcome.sample);
  }
  if (samples.size > 0) stats.exceptionSamples = Array.from(samples);
  return stats;
}

// HTTP 429 (Too Many Requests) or 403 (Forbidden) from ANY stage, at ANY
// point in a run, means Wikidata/Wikimedia is actively refusing us — not a
// one-off blip like a 500 or a timeout. Matches wikidata.ts's
// "<stage>_http_<status>" reason shape regardless of which stage or call
// (single-name search/entities/pageviews, or the batch resolution call)
// produced it.
function isRateLimitReason(reason: string): boolean {
  return reason.endsWith("_http_429") || reason.endsWith("_http_403");
}

/** Per-tick background sweep: (re)checks up to 40 tracked entities against
 * Wikidata/Wikipedia. Tries resolveNamesBatch first — ONE wbgetentities
 * call for the whole batch's names — so entities whose canonical name is an
 * exact Wikipedia title skip straight to pageviews; everything the batch
 * didn't resolve falls back to the full per-name lookupWikidataFame path,
 * CHUNK_SIZE (3) at a time, each chunk's entities running concurrently via
 * Promise.all — bounded parallelism that stays polite to Wikimedia's APIs
 * without the complexity of a streaming pool. Runs within a ~12s wall-clock
 * budget checked between chunks (never pre-empting one already in flight)
 * — a sweep that runs long simply processes fewer chunks this tick and
 * picks up the rest next time, the same degrade entity-ingest.ts's LLM
 * wall-clock budget uses. Each chunk's outcomes are collected via
 * Promise.all and reduced into stats afterward — never a counter mutated
 * from inside the concurrent section.
 *
 * Circuit breaker: continuing to hammer a service that just told us "no"
 * both sustains whatever block triggered it and is simply impolite to a
 * free public API. One 429/403 is enough signal for one run — abort the
 * rest immediately and let the next run (another ~30 minutes away, per the
 * ingest cron schedule) try again with a clean slate. Entities in chunks
 * never reached are simply never passed to checkAndWriteEntityFame, so
 * their fame_checked_at is left completely untouched and they retry on the
 * normal schedule next time — the same "never stamp what you didn't
 * attempt" invariant the wall-clock budget above already relies on. */
export async function runFameSweep(
  sql: Sql,
  now: Date = new Date(),
  deadline: number = Date.now() + SWEEP_WALL_CLOCK_BUDGET_MS,
): Promise<FameSweepStats> {
  const batch = await selectSweepBatch(sql);
  const start = await resolveBatch(batch.map((entity) => entity.canonicalName));
  if (!start.ok) return start.stats;
  const check = (entity: FameCheckEntity) => checkAndWriteEntityFame(sql, entity, now, start.matches.get(entity.canonicalName));
  return sweepChunks(batch, check, deadline);
}

type BatchStart = { ok: true; matches: Map<string, EntityDetails> } | { ok: false; stats: FameSweepStats };

// One resolveNamesBatch call for a whole batch. A 429/403 aborts the run
// before any item is touched. Any other batch failure (timeout, 500,
// malformed body) only means no name gets the shortcut: each item falls
// back to its own per-name lookup.
async function resolveBatch(names: string[]): Promise<BatchStart> {
  const batchResolution = await resolveNamesBatch(names);
  if (!batchResolution.ok && isRateLimitReason(batchResolution.reason)) {
    const stats = { checked: 0, succeeded: 0, failed: 0, failureReasons: { [batchResolution.reason]: 1 }, abortedReason: "rate_limited" };
    return { ok: false, stats };
  }
  if (!batchResolution.ok) return { ok: true, matches: new Map<string, EntityDetails>() };
  return { ok: true, matches: batchResolution.matches };
}

// CHUNK_SIZE checks at a time until the deadline, never pre-empting a chunk
// in flight. One 429/403 stops the run (the circuit breaker above).
async function sweepChunks<T>(items: T[], check: (item: T) => Promise<FameCheckOutcome>, deadline: number): Promise<FameSweepStats> {
  const outcomes: FameCheckOutcome[] = [];
  let abortedReason: string | undefined;
  for (const chunk of chunkItems(items, CHUNK_SIZE)) {
    if (Date.now() >= deadline) break;
    const chunkOutcomes = await Promise.all(chunk.map(check));
    outcomes.push(...chunkOutcomes);
    const rateLimited = chunkOutcomes.some((o) => o.outcome === "failure" && isRateLimitReason(o.reason));
    if (rateLimited) {
      abortedReason = "rate_limited";
      break;
    }
  }
  const stats = tallyOutcomes(outcomes);
  return abortedReason ? { ...stats, abortedReason } : stats;
}

// ---- Candidate fame check (docs/entities-spec.md 2.3 item 2) ----

export interface FameCheckCandidate {
  nameNorm: string;
  /** wiki_title, else display_name. */
  lookupName: string;
}

const CANDIDATE_REVIEW_DAYS = 30;
const CANDIDATE_MIN_OUTLETS = 3;

/** Unknown candidates due a (re)check that pass rules 1, 2, 4 and 5 of spec
 * 3.5, never-checked first, then the newest sighting; at most 40. A
 * candidate's outlets are its source_names, because candidate_articles has
 * no links before migration 013. */
async function selectCandidateBatch(sql: Sql, now: Date): Promise<FameCheckCandidate[]> {
  const retryCut = new Date(now.getTime() - UNKNOWN_RETRY_HOURS * 3600_000).toISOString();
  const firstSeenCut = new Date(now.getTime() - CANDIDATE_REVIEW_DAYS * 86_400_000).toISOString();
  const rows = await sql`
    SELECT name_norm, display_name, wiki_title, first_seen_at, cardinality(source_names) AS outlets
    FROM entity_candidates
    WHERE fame = 'unknown'
      AND (fame_checked_at IS NULL OR fame_checked_at < ${retryCut}::timestamptz)
      AND first_seen_at >= ${firstSeenCut}::timestamptz
      AND cardinality(source_names) >= ${CANDIDATE_MIN_OUTLETS}
    ORDER BY (fame_checked_at IS NULL) DESC, last_seen_at DESC
  `;
  if (rows.length === 0) return [];
  const entityRows = await sql`SELECT canonical_name FROM entities`;
  const entityNames = new Set(entityRows.map((row) => fold(String(row.canonical_name))));
  const passes = (row: SqlRow) =>
    passesReviewBasics(
      { kind: "candidate", name: String(row.display_name), fame: "unknown", firstSeenAt: new Date(String(row.first_seen_at)),
        outlets: Number(row.outlets), returnedAt: null },
      entityNames,
      now,
    );
  return rows.filter(passes).slice(0, BATCH_LIMIT).map((row) => ({
    nameNorm: String(row.name_norm),
    lookupName: String(row.wiki_title ?? row.display_name),
  }));
}

async function stampCandidate(sql: Sql, nameNorm: string, now: Date): Promise<void> {
  await sql`UPDATE entity_candidates SET fame_checked_at = ${now.toISOString()}::timestamptz WHERE name_norm = ${nameNorm}`;
}

/** One candidate's lookup and write. A failed lookup or a throw stamps only
 * fame_checked_at, so the candidate retries after 6 hours. A lookup with no
 * match keeps the stored wiki_title. */
export async function checkCandidateFame(
  sql: Sql,
  candidate: FameCheckCandidate,
  now: Date,
  batchMatch?: EntityDetails,
): Promise<FameCheckOutcome> {
  try {
    const result = batchMatch ? await lookupFameFromMatch(batchMatch, now) : await lookupWikidataFame(candidate.lookupName, now);
    if (!result.ok) {
      await stampCandidate(sql, candidate.nameNorm, now);
      return { outcome: "failure", reason: result.reason };
    }
    const { matched, sitelinks, medianMonthlyPageviews, wikiTitle } = result.lookup;
    const fame = computeWikiFameVerdict({ matched, sitelinks, medianMonthlyPageviews });
    await sql`
      UPDATE entity_candidates
      SET fame = ${fame}, wiki_title = COALESCE(${wikiTitle}, wiki_title),
          wiki_pageviews_monthly = ${medianMonthlyPageviews}, fame_checked_at = ${now.toISOString()}::timestamptz
      WHERE name_norm = ${candidate.nameNorm}
    `;
    return { outcome: "success" };
  } catch (err) {
    const { reason, sample } = describeException(err);
    console.error(`[fame-sweep] candidate check threw name=${JSON.stringify(candidate.nameNorm)}`, err);
    await stampCandidate(sql, candidate.nameNorm, now);
    return { outcome: "failure", reason, sample };
  }
}

/** Checks up to 40 unknown candidates, the same way runFameSweep checks
 * entities, so To review holds only names Wikipedia does not know well. */
export async function runCandidateFameSweep(sql: Sql, now: Date, deadline: number): Promise<FameSweepStats> {
  if (Date.now() >= deadline) return { checked: 0, succeeded: 0, failed: 0, failureReasons: {} };
  const batch = await selectCandidateBatch(sql, now);
  const start = await resolveBatch(batch.map((candidate) => candidate.lookupName));
  if (!start.ok) return start.stats;
  const check = (candidate: FameCheckCandidate) => checkCandidateFame(sql, candidate, now, start.matches.get(candidate.lookupName));
  return sweepChunks(batch, check, deadline);
}
