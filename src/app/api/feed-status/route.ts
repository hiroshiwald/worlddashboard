import { NextResponse } from "next/server";
import { getSql } from "@/lib/server/db";
import { loadSources } from "@/lib/server/run-ingest";
import { isFetchableFeed } from "@/lib/feed-fetcher";
import { loadFeedStatus } from "@/lib/server/feed-status";

export const dynamic = "force-dynamic";

export async function GET() {
  if (!process.env.DATABASE_URL) {
    return NextResponse.json({ error: "DATABASE_URL is not configured" }, { status: 503 });
  }
  const feeds = loadSources()
    .filter(isFetchableFeed)
    .map((s) => ({ name: s.name, category: s.category, url: s.url }));
  return NextResponse.json(await loadFeedStatus(getSql(), feeds, new Date()));
}
