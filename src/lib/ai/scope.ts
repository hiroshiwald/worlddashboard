// The World / AI switch (AI-RADAR-PLAN.md 11.1). Pure: shared by the
// middleware, the routes and the client.

import type { FeedItem } from "@/lib/types";

/** World shows every article. AI shows only articles tagged is_ai. */
export type Scope = "world" | "ai";

export class ScopeParamError extends Error {}

/** Route boundary. No `scope` param is World, `scope=ai` is AI; any other
 * value, or the param given twice, is refused. */
export function parseScope(params: URLSearchParams): Scope {
  const values = params.getAll("scope");
  if (values.length === 0) return "world";
  if (values.length === 1 && values[0] === "ai") return "ai";
  throw new ScopeParamError('scope must be "ai" or absent');
}

/** True for a request that can read AI data: any `scope=ai`, or a path
 * under /api/ai/. Every method counts: Next.js answers HEAD with the GET
 * handler. The middleware requires the admin login for these. */
export function isAiRequest(pathname: string, params: URLSearchParams): boolean {
  if (pathname === "/api/ai" || pathname.startsWith("/api/ai/")) return true;
  return params.getAll("scope").includes("ai");
}

/** The scope the tabs read: the stored choice for the admin, World for
 * everyone else. null while it is not known yet: the stored choice is not
 * read, or it is AI and the session check has not answered. */
export function resolveScope(stored: Scope | null, admin: boolean, sessionKnown: boolean): Scope | null {
  if (stored === null) return null;
  if (stored === "world") return "world";
  if (!sessionKnown) return null;
  if (admin) return "ai";
  return "world";
}

/** A localStorage value read back as a scope; anything but "ai" is World. */
export function parseStoredScope(raw: string | null): Scope {
  if (raw === "ai") return "ai";
  return "world";
}

/** Adds scope=ai to a request URL in AI mode. World URLs stay as they are. */
export function withScope(url: string, scope: Scope): string {
  if (scope === "world") return url;
  const separator = url.includes("?") ? "&" : "?";
  return `${url}${separator}scope=ai`;
}

/** Snapshot slot per scope, so a World copy never shows in AI mode. */
export function snapshotKey(base: string, scope: Scope): string {
  if (scope === "world") return base;
  return `${base}:ai`;
}

/** World keeps every item (the same array). AI keeps items tagged is_ai. */
export function scopeItems(items: FeedItem[], scope: Scope): FeedItem[] {
  if (scope === "world") return items;
  return items.filter((item) => item.isAi === true);
}
