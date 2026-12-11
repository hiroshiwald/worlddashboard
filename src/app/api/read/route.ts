import { NextRequest, NextResponse } from "next/server";
import { getSql } from "@/lib/server/db";
import { markRead, parseReadLink } from "@/lib/server/feed-status";

export const dynamic = "force-dynamic";

// Open to every visitor: a read by anyone counts on the Status tab.
export async function POST(req: NextRequest) {
  if (!process.env.DATABASE_URL) {
    return NextResponse.json({ error: "DATABASE_URL is not configured" }, { status: 503 });
  }
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const link = parseReadLink(body);
  if (link === null) {
    return NextResponse.json({ error: "Invalid request body: link must be an http(s) URL" }, { status: 400 });
  }
  return NextResponse.json({ marked: await markRead(getSql(), link, new Date()) });
}
