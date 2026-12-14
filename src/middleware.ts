import { NextRequest, NextResponse } from "next/server";
import { SESSION_COOKIE, isAdminToken } from "@/lib/server/session";
import { isAiRead } from "@/lib/ai/scope";

export const config = { matcher: "/api/:path*" };

const GUARDED_POST = new Set([
  "/api/activity",
  "/api/candidates",
  "/api/entities/combine",
  "/api/entities/separate",
  "/api/feed-repair",
  "/api/signals",
]);
const ENTITY_PATH = /^\/api\/entities\/[^/]+$/;

export function isGuarded(method: string, pathname: string): boolean {
  const path = pathname.length > 1 ? pathname.replace(/\/$/, "") : pathname;
  if (method === "POST") return GUARDED_POST.has(path);
  if (method === "PATCH") return ENTITY_PATH.test(path);
  return false;
}

// Admin writes, and every AI read while AI Radar is private (AI-RADAR-PLAN.md 11.1 item 6).
function needsAdmin(req: NextRequest): boolean {
  const { pathname, searchParams } = req.nextUrl;
  return isGuarded(req.method, pathname) || isAiRead(req.method, pathname, searchParams);
}

export async function middleware(req: NextRequest): Promise<NextResponse> {
  if (!needsAdmin(req)) return NextResponse.next();

  const secret = process.env.SESSION_SECRET;
  if (!secret || !process.env.ADMIN_PASSWORD) {
    return NextResponse.json({ error: "Admin login is not configured" }, { status: 503 });
  }
  if (!(await isAdminToken(secret, req.cookies.get(SESSION_COOKIE)?.value))) {
    return NextResponse.json({ error: "Admin login required" }, { status: 401 });
  }
  return NextResponse.next();
}
