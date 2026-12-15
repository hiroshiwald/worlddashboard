import { NextRequest, NextResponse } from "next/server";
import { getSql } from "@/lib/server/db";
import { runIngest } from "@/lib/server/run-ingest";
import { checkJobAccess } from "@/lib/server/job-auth";
import { getLastIngestAt, tryAcquireLock } from "@/lib/server/tick";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Takes the same lock as /api/tick. Two runs at once would send the same
// articles to the language model twice and add their name counts twice.
// A skipped run reports the newest article's time, so the scheduled job can
// still flag an outage while ticks hold the lock.
async function handleIngest(): Promise<NextResponse> {
  if (!process.env.DATABASE_URL) {
    return NextResponse.json({ error: "DATABASE_URL is not configured" }, { status: 503 });
  }
  const sql = getSql();
  const wonLock = await tryAcquireLock(sql);
  if (!wonLock) {
    const lastIngestAt = await getLastIngestAt(sql);
    return NextResponse.json({ triggered: false, reason: "locked", lastIngestAt: lastIngestAt ? lastIngestAt.toISOString() : null });
  }
  const result = await runIngest();
  return NextResponse.json(result.body, { status: result.status });
}

export async function POST(req: NextRequest) {
  const denied = checkJobAccess(req);
  if (denied) return denied;
  return handleIngest();
}

// Vercel Cron Jobs always trigger via GET, so vercel.json's daily fallback
// cron needs a GET handler too, authorized via the CRON_SECRET bearer path.
export async function GET(req: NextRequest) {
  const denied = checkJobAccess(req);
  if (denied) return denied;
  return handleIngest();
}
