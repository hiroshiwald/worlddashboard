import { NextRequest, NextResponse } from "next/server";
import { getSql } from "@/lib/server/db";
import { checkJobAccess } from "@/lib/server/job-auth";
import { searchNow } from "@/lib/server/feed-repair-search";

// The daily replacement search (.github/workflows/feed-repair.yml). It only
// stores offers: the admin approves each new address on the Status tab.
export const dynamic = "force-dynamic";
export const maxDuration = 60;

async function handleSearch(req: NextRequest): Promise<NextResponse> {
  const denied = checkJobAccess(req);
  if (denied) return denied;
  if (!process.env.DATABASE_URL) {
    return NextResponse.json({ error: "DATABASE_URL is not configured" }, { status: 503 });
  }
  const run = await searchNow(getSql());
  if (run === null) return NextResponse.json({ paused: true });
  return NextResponse.json(run);
}

export async function POST(req: NextRequest) {
  return handleSearch(req);
}

// Vercel cron requests are GETs.
export async function GET(req: NextRequest) {
  return handleSearch(req);
}
