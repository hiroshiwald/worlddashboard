import { NextRequest, NextResponse } from "next/server";
import { getSql } from "@/lib/server/db";
import { MAX_STRING_LEN } from "@/lib/server/candidate-actions";
import { fold } from "@/lib/server/names";
import { loadNames, searchNames } from "@/lib/server/name-lists";

export const dynamic = "force-dynamic";

/** The Entities tab's four lists, or with ?q= up to 50 matching names
 * (docs/entities-spec.md 4.1, 4.2). */
export async function GET(req: NextRequest) {
  if (!process.env.DATABASE_URL) {
    return NextResponse.json({ error: "DATABASE_URL is not configured" }, { status: 503 });
  }
  const q = req.nextUrl.searchParams.get("q");
  if (q === null) return NextResponse.json(await loadNames(getSql(), new Date()));
  if (q.length > MAX_STRING_LEN || fold(q) === "") {
    return NextResponse.json({ error: "q must have letters or digits, at most 200 characters" }, { status: 400 });
  }
  return NextResponse.json({ matches: await searchNames(getSql(), q, new Date()) });
}
