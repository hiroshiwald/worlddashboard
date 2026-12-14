import { NextRequest, NextResponse } from "next/server";
import { getSql } from "@/lib/server/db";
import { loadSources } from "@/lib/server/run-ingest";
import { isFetchableFeed } from "@/lib/feed-fetcher";
import { loadFeedStatus } from "@/lib/server/feed-status";
import { AI_CATEGORY } from "@/lib/ai/is-ai";
import { parseScope, ScopeParamError, type Scope } from "@/lib/ai/scope";

export const dynamic = "force-dynamic";

// ?scope=ai (admin only, src/middleware.ts) keeps the category "AI" feeds.
export async function GET(req: NextRequest) {
  if (!process.env.DATABASE_URL) {
    return NextResponse.json({ error: "DATABASE_URL is not configured" }, { status: 503 });
  }
  let scope: Scope;
  try {
    scope = parseScope(new URL(req.url).searchParams);
  } catch (err) {
    if (err instanceof ScopeParamError) return NextResponse.json({ error: err.message }, { status: 400 });
    throw err;
  }
  const feeds = loadSources()
    .filter(isFetchableFeed)
    .filter((s) => scope === "world" || s.category === AI_CATEGORY)
    .map((s) => ({ name: s.name, category: s.category, url: s.url }));
  return NextResponse.json(await loadFeedStatus(getSql(), feeds, new Date()));
}
