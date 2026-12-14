import { NextRequest, NextResponse } from "next/server";
import { getSql } from "@/lib/server/db";
import { ValidationError } from "@/lib/server/entity-admin";
import { loadEmerging, parseDays } from "@/lib/server/emerging";
import { parseScope, ScopeParamError } from "@/lib/ai/scope";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  if (!process.env.DATABASE_URL) {
    return NextResponse.json({ error: "DATABASE_URL is not configured" }, { status: 503 });
  }
  try {
    const params = new URL(req.url).searchParams;
    const days = parseDays(params.get("days"));
    const ai = parseScope(params) === "ai";
    return NextResponse.json(await loadEmerging(getSql(), days, new Date(), ai));
  } catch (err) {
    if (err instanceof ValidationError || err instanceof ScopeParamError) {
      return NextResponse.json({ error: err.message }, { status: 400 });
    }
    throw err;
  }
}
