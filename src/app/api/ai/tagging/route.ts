import { NextResponse } from "next/server";
import { getSql } from "@/lib/server/db";
import { loadAiTaggingStatus } from "@/lib/ai/tagging";

export const dynamic = "force-dynamic";

/** Admin only (src/middleware.ts guards /api/ai/*). The AI empty states read it. */
export async function GET() {
  if (!process.env.DATABASE_URL) {
    return NextResponse.json({ error: "DATABASE_URL is not configured" }, { status: 503 });
  }
  return NextResponse.json(await loadAiTaggingStatus(getSql()));
}
