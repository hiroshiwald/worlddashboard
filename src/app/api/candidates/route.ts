import { NextRequest, NextResponse } from "next/server";
import { getSql } from "@/lib/server/db";
import type { SqlRow } from "@/lib/server/db";
import { isBoundedNonEmpty, loadCandidate, decideCandidate, CONFLICT_MESSAGE } from "@/lib/server/candidate-actions";
import { isLevel, type Level } from "@/lib/server/names";

export const dynamic = "force-dynamic";

// ---- GET: promotable candidates (>=3 distinct sources, >=2 distinct days, seen within 14d) ----

function toIsoString(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  return new Date(value as string).toISOString();
}

function toCandidateJson(row: SqlRow) {
  const sourceNames = Array.isArray(row.source_names) ? (row.source_names as string[]) : [];
  const sampleTitles = Array.isArray(row.sample_titles) ? (row.sample_titles as string[]) : [];
  const contexts = Array.isArray(row.contexts) ? (row.contexts as string[]) : [];
  const coEntities = Array.isArray(row.co_entities) ? (row.co_entities as string[]) : [];
  return {
    nameNorm: String(row.name_norm),
    displayName: String(row.display_name),
    typeHint: String(row.type_hint),
    firstSeenAt: toIsoString(row.first_seen_at),
    lastSeenAt: toIsoString(row.last_seen_at),
    mentionCount: Number(row.mention_count),
    sourceNames,
    sourceCount: sourceNames.length,
    dayCount: Number(row.day_count),
    sampleTitles,
    contexts,
    coEntities,
  };
}

export async function GET() {
  if (!process.env.DATABASE_URL) {
    return NextResponse.json({ error: "DATABASE_URL is not configured" }, { status: 503 });
  }

  const sql = getSql();
  const rows = await sql`
    SELECT name_norm, display_name, type_hint, first_seen_at, last_seen_at,
           mention_count, source_names, day_count, sample_titles, contexts, co_entities
    FROM entity_candidates
    WHERE array_length(source_names, 1) >= 3
      AND day_count >= 2
      AND last_seen_at >= now() - INTERVAL '14 days'
    ORDER BY array_length(source_names, 1) DESC
  `;

  return NextResponse.json({ candidates: rows.map(toCandidateJson) });
}

// ---- POST: the owner's level for a candidate ----

interface CandidateDecision {
  nameNorm: string;
  attention: Level | null;
}

/** attention must be present: null asks for an entity id with no level. */
function parseDecision(body: unknown): CandidateDecision | null {
  if (typeof body !== "object" || body === null) return null;
  const b = body as Record<string, unknown>;
  if (!isBoundedNonEmpty(b.nameNorm)) return null;
  if (b.attention !== null && !isLevel(b.attention)) return null;
  return { nameNorm: b.nameNorm, attention: b.attention };
}

export async function POST(req: NextRequest) {
  if (!process.env.DATABASE_URL) {
    return NextResponse.json({ error: "DATABASE_URL is not configured" }, { status: 503 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const decision = parseDecision(body);
  if (!decision) return NextResponse.json({ error: "Invalid request body" }, { status: 400 });

  const sql = getSql();
  const candidate = await loadCandidate(sql, decision.nameNorm);
  if (!candidate) return NextResponse.json({ error: "Candidate not found" }, { status: 404 });

  const id = await decideCandidate(sql, candidate, decision.attention, new Date());
  if (id === null) return NextResponse.json({ error: CONFLICT_MESSAGE }, { status: 409 });
  return NextResponse.json({ id });
}
