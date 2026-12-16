import type { Sql } from "./db";
import { checkAndWriteEntityFame } from "./fame-sweep";
import { setLevel, type Level } from "./names";

// The decision on a candidate, used by /api/candidates POST. Lives here
// rather than being exported directly
// from src/app/api/candidates/route.ts because Next.js's App Router only
// permits a route.ts file to export recognized HTTP handlers and route
// segment config — any other export fails `next build`'s route type check.

export const MAX_STRING_LEN = 200;

export function isBoundedNonEmpty(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0 && value.length <= MAX_STRING_LEN;
}

export interface CandidateSnapshot {
  nameNorm: string;
  displayName: string;
  typeHint: string;
  firstSeenAt: unknown;
  lastSeenAt: unknown;
}

export async function loadCandidate(sql: Sql, nameNorm: string): Promise<CandidateSnapshot | null> {
  const rows = await sql`
    SELECT name_norm, display_name, type_hint, first_seen_at, last_seen_at
    FROM entity_candidates
    WHERE name_norm = ${nameNorm}
  `;
  if (rows.length === 0) return null;
  const row = rows[0];
  return {
    nameNorm: String(row.name_norm),
    displayName: String(row.display_name),
    typeHint: String(row.type_hint),
    firstSeenAt: row.first_seen_at,
    lastSeenAt: row.last_seen_at,
  };
}

export async function deleteCandidate(sql: Sql, nameNorm: string): Promise<void> {
  await sql`DELETE FROM entity_candidates WHERE name_norm = ${nameNorm}`;
}

async function existingEntityId(sql: Sql, canonicalName: string): Promise<number | null> {
  const rows = await sql`SELECT id FROM entities WHERE canonical_name = ${canonicalName}`;
  if (rows.length === 0) return null;
  return Number(rows[0].id);
}

async function copyCandidateLinks(sql: Sql, nameNorm: string, entityId: number): Promise<void> {
  await sql`
    INSERT INTO article_entities (article_id, entity_id)
    SELECT article_id, ${entityId} FROM candidate_articles WHERE name_norm = ${nameNorm}
    ON CONFLICT DO NOTHING
  `;
}

// A lookup/write failure here must never surface as a route-level error:
// the decision is already stored, so a Wikidata hiccup only means fame
// stays 'unknown' until fame-sweep.ts's periodic sweep retries it.
async function inlineFameCheck(sql: Sql, id: number, canonicalName: string): Promise<void> {
  try {
    await checkAndWriteEntityFame(sql, { id, canonicalName, aliases: [], notAliases: [] });
  } catch (err) {
    console.error("candidates decide: inline fame check failed (non-fatal, sweep will retry)", err);
  }
}

/** The owner's decision on a candidate (spec 3.1). Inserts the entity, or
 * finds the entity that already has the name (an hourly ingest can create
 * it between page load and click), sets the level, moves the candidate's
 * article links to the entity and deletes the candidate. Returns the entity
 * id, or null when the insert conflicted and no entity has the name.
 * Ingest passes checkFame false: the Wikidata call would spend its run
 * time, and the fame sweep rates the new entity later. */
export async function decideCandidate(
  sql: Sql, candidate: CandidateSnapshot, attention: Level | null, now: Date, checkFame = true,
): Promise<number | null> {
  const inserted = await sql`
    INSERT INTO entities (canonical_name, type, first_seen_at, last_seen_at)
    VALUES (${candidate.displayName}, ${candidate.typeHint}, ${candidate.firstSeenAt}, ${candidate.lastSeenAt})
    ON CONFLICT (canonical_name) DO NOTHING
    RETURNING id
  `;
  const isNew = inserted.length > 0;
  let id: number | null = null;
  if (isNew) id = Number(inserted[0].id);
  else id = await existingEntityId(sql, candidate.displayName);
  if (id === null) return null;

  await setLevel(sql, id, attention, now);
  await copyCandidateLinks(sql, candidate.nameNorm, id);
  await deleteCandidate(sql, candidate.nameNorm);
  if (checkFame && isNew && attention !== "ignore") await inlineFameCheck(sql, id, candidate.displayName);
  return id;
}

export const CONFLICT_MESSAGE = "Could not resolve a naming conflict for this candidate — please retry";
