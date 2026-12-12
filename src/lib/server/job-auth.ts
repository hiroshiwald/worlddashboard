import { NextRequest, NextResponse } from "next/server";

// Scheduled jobs (/api/ingest, /api/feed-repair/cron) accept either the
// direct ingest key or Vercel's Authorization: Bearer CRON_SECRET convention
// (Vercel cron requests can't set custom headers).
function isAuthorized(req: NextRequest): boolean {
  const ingestKey = req.headers.get("x-ingest-key");
  if (ingestKey && ingestKey === process.env.INGEST_SECRET) return true;

  const cronSecret = process.env.CRON_SECRET;
  const authHeader = req.headers.get("authorization");
  return Boolean(cronSecret) && authHeader === `Bearer ${cronSecret}`;
}

/** Null when the request may run the job; otherwise the answer to send. */
export function checkJobAccess(req: NextRequest): NextResponse | null {
  if (!process.env.INGEST_SECRET) {
    return NextResponse.json(
      { error: "INGEST_SECRET is not configured" },
      { status: 500 },
    );
  }
  if (!isAuthorized(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  return null;
}
