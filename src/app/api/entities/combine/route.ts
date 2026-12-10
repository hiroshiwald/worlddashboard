import { NextRequest, NextResponse } from "next/server";
import { getSql } from "@/lib/server/db";
import { combineEntities, isEntityId, MAX_COMBINE } from "@/lib/server/names";

export const dynamic = "force-dynamic";

interface CombineBody {
  mainId: number;
  memberIds: number[];
}

/** mainId and 1 to MAX_COMBINE distinct memberIds, none equal to mainId. */
function parseCombine(body: unknown): CombineBody | null {
  if (typeof body !== "object" || body === null) return null;
  const b = body as Record<string, unknown>;
  if (!isEntityId(b.mainId) || !Array.isArray(b.memberIds)) return null;
  const memberIds: unknown[] = b.memberIds;
  if (memberIds.length === 0 || memberIds.length > MAX_COMBINE) return null;
  if (!memberIds.every(isEntityId)) return null;
  const distinct = new Set(memberIds);
  if (distinct.size !== memberIds.length || distinct.has(b.mainId)) return null;
  return { mainId: b.mainId, memberIds: memberIds as number[] };
}

/** The owner's Combine (docs/entities-spec.md 3.2, 4.5). */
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
  const parsed = parseCombine(body);
  if (!parsed) return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
  const result = await combineEntities(getSql(), parsed.mainId, parsed.memberIds, new Date());
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json({ ok: true, previousLevel: result.previousLevel, level: result.level, previousDates: result.previousDates });
}
