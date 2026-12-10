import { NextRequest, NextResponse } from "next/server";
import { getSql } from "@/lib/server/db";
import { isBoundedNonEmpty, loadCandidate, decideCandidate, CONFLICT_MESSAGE } from "@/lib/server/candidate-actions";
import { isLevel, type Level } from "@/lib/server/names";

export const dynamic = "force-dynamic";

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
