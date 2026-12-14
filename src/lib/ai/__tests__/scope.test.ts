import { describe, it, expect } from "vitest";
import {
  ScopeParamError, isAiRequest, parseScope, resolveScope, parseStoredScope, scopeItems, snapshotKey, withScope,
} from "@/lib/ai/scope";
import type { FeedItem } from "@/lib/types";

function params(query: string): URLSearchParams {
  return new URLSearchParams(query);
}

describe("parseScope", () => {
  it("is World without the param and AI with scope=ai", () => {
    expect(parseScope(params(""))).toBe("world");
    expect(parseScope(params("limit=5"))).toBe("world");
    expect(parseScope(params("scope=ai"))).toBe("ai");
  });

  it.each(["scope=", "scope=AI", "scope=world", "scope=ai&scope=ai", "scope=all"])("refuses %s", (query) => {
    expect(() => parseScope(params(query))).toThrow(ScopeParamError);
  });
});

describe("isAiRequest", () => {
  it("is true for scope=ai, also among other values", () => {
    expect(isAiRequest("/api/feed", params("scope=ai"))).toBe(true);
    expect(isAiRequest("/api/feed", params("scope=x&scope=ai"))).toBe(true);
  });

  it("is true under /api/ai", () => {
    expect(isAiRequest("/api/ai/tagging", params(""))).toBe(true);
    expect(isAiRequest("/api/ai", params(""))).toBe(true);
  });

  it("is false for World requests and look-alike paths", () => {
    expect(isAiRequest("/api/feed", params(""))).toBe(false);
    expect(isAiRequest("/api/feed", params("scope=AI"))).toBe(false);
    expect(isAiRequest("/api/aim", params(""))).toBe(false);
  });
});

describe("resolveScope and parseStoredScope", () => {
  it("gives World to everyone but the admin once the session is known", () => {
    expect(resolveScope("ai", false, true)).toBe("world");
    expect(resolveScope("ai", true, true)).toBe("ai");
    expect(resolveScope("world", true, true)).toBe("world");
  });

  it("is unknown until the stored choice is read, and for AI until the session answers", () => {
    expect(resolveScope(null, false, false)).toBeNull();
    expect(resolveScope(null, true, true)).toBeNull();
    expect(resolveScope("ai", false, false)).toBeNull();
    expect(resolveScope("world", false, false)).toBe("world");
  });

  it("reads only the exact stored value ai as AI", () => {
    expect(parseStoredScope("ai")).toBe("ai");
    expect(parseStoredScope(null)).toBe("world");
    expect(parseStoredScope("AI")).toBe("world");
  });
});

describe("withScope and snapshotKey", () => {
  it("leaves World URLs and keys as they are", () => {
    expect(withScope("/api/graph", "world")).toBe("/api/graph");
    expect(snapshotKey("graph", "world")).toBe("graph");
  });

  it("adds scope=ai with the right separator and gives AI its own key", () => {
    expect(withScope("/api/graph", "ai")).toBe("/api/graph?scope=ai");
    expect(withScope("/api/emerging?days=7", "ai")).toBe("/api/emerging?days=7&scope=ai");
    expect(snapshotKey("graph", "ai")).toBe("graph:ai");
  });
});

describe("scopeItems", () => {
  const item = (id: string, isAi?: boolean): FeedItem => ({
    id, title: id, link: id, published: "2026-12-14T00:00:00.000Z", summary: "",
    sourceName: "S", sourceCategory: "News", sourceTier: "1", imageUrl: "", isAi,
  });
  const items = [item("a", true), item("b", false), item("c")];

  it("returns the same array in World mode", () => {
    expect(scopeItems(items, "world")).toBe(items);
  });

  it("keeps only items tagged AI in AI mode", () => {
    expect(scopeItems(items, "ai").map((i) => i.id)).toEqual(["a"]);
  });
});
