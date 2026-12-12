import { NextRequest, NextResponse } from "next/server";
import { runIngest } from "@/lib/server/run-ingest";
import { checkJobAccess } from "@/lib/server/job-auth";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

async function handleIngest(): Promise<NextResponse> {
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
