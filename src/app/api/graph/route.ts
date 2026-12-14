import { NextRequest, NextResponse } from "next/server";
import { getSql } from "@/lib/server/db";
import { loadGraph } from "@/lib/server/graph";
import { parseScope, ScopeParamError, type Scope } from "@/lib/ai/scope";

export const dynamic = "force-dynamic";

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
  return NextResponse.json(await loadGraph(getSql(), new Date(), scope === "ai"));
}
