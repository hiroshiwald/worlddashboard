import { NextRequest, NextResponse } from "next/server";
import { getSql, type Sql } from "@/lib/server/db";
import { isFetchableFeed } from "@/lib/feed-fetcher";
import { loadSources } from "@/lib/server/run-ingest";
import { approveCandidate, rejectCandidate, restoreAddress, setHold, type Hold } from "@/lib/server/feed-repair";
import { searchNow } from "@/lib/server/feed-repair-search";

// The admin's feed repair actions on the Status tab. Admin only: the path is
// in GUARDED_POST (src/middleware.ts).
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const ACTIONS = ["search", "approve", "reject", "restore", "keep", "off", "resume"] as const;
type Action = (typeof ACTIONS)[number];
const HOLD_OF: Record<"keep" | "off" | "resume", Hold | null> = { keep: "kept", off: "off", resume: null };

interface RepairRequest {
  action: Action;
  source: string;
  url: string;
  /** The feed's address in sources-data.json. */
  fileUrl: string;
}

/** The request, or the reason it is refused. `files` maps each feed's name
 * to its address in sources-data.json. */
function parseRequest(body: unknown, files: Map<string, string>): RepairRequest | string {
  if (typeof body !== "object" || body === null) return "The body must be a JSON object.";
  const b = body as Record<string, unknown>;
  const action = ACTIONS.find((a) => a === b.action);
  if (action === undefined) return `action must be one of: ${ACTIONS.join(", ")}.`;
  if (action === "search") return { action, source: "", url: "", fileUrl: "" };
  if (typeof b.source !== "string") return "source must name a feed.";
  const fileUrl = files.get(b.source);
  if (fileUrl === undefined) return "source must name a feed.";
  if (action !== "approve" && action !== "reject") return { action, source: b.source, url: "", fileUrl };
  if (typeof b.url !== "string" || b.url === "") return "url is required to approve or reject an address.";
  return { action, source: b.source, url: b.url, fileUrl };
}

async function decide(sql: Sql, r: RepairRequest): Promise<NextResponse> {
  if (r.action === "restore") {
    if (await restoreAddress(sql, r.source)) return NextResponse.json({ ok: true });
    return NextResponse.json({ error: "This feed uses its address in sources-data.json already." }, { status: 409 });
  }
  let done: boolean;
  if (r.action === "approve") done = await approveCandidate(sql, r.source, r.url, r.fileUrl, new Date());
  else done = await rejectCandidate(sql, r.source, r.url);
  if (!done) return NextResponse.json({ error: "That address is no longer on offer, or another feed uses it." }, { status: 409 });
  return NextResponse.json({ ok: true });
}

async function act(sql: Sql, r: RepairRequest): Promise<NextResponse> {
  if (r.action === "search") {
    const run = await searchNow(sql);
    if (run === null) return NextResponse.json({ error: "Activity is paused." }, { status: 409 });
    return NextResponse.json(run);
  }
  if (r.action === "approve" || r.action === "reject" || r.action === "restore") return decide(sql, r);
  await setHold(sql, r.source, HOLD_OF[r.action]);
  return NextResponse.json({ ok: true });
}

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
  const files = new Map(loadSources().filter(isFetchableFeed).map((s) => [s.name, s.url]));
  const parsed = parseRequest(body, files);
  if (typeof parsed === "string") return NextResponse.json({ error: parsed }, { status: 400 });
  return act(getSql(), parsed);
}
