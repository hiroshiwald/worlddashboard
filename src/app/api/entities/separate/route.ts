import { NextRequest, NextResponse } from "next/server";
import { getSql } from "@/lib/server/db";
import { isEntityId, separateEntities } from "@/lib/server/names";

export const dynamic = "force-dynamic";

interface SeparateBody {
  id: number;
  fromId: number;
  undo: boolean;
}

/** Two different ids and an explicit undo flag. */
function parseSeparate(body: unknown): SeparateBody | null {
  if (typeof body !== "object" || body === null) return null;
  const b = body as Record<string, unknown>;
  if (!isEntityId(b.id) || !isEntityId(b.fromId) || b.id === b.fromId) return null;
  if (typeof b.undo !== "boolean") return null;
  return { id: b.id, fromId: b.fromId, undo: b.undo };
}

/** Separate, No and their Undo (docs/entities-spec.md 3.3, 4.5). */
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
  const parsed = parseSeparate(body);
  if (!parsed) return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
  const result = await separateEntities(getSql(), parsed.id, parsed.fromId, parsed.undo);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json({ ok: true });
}
