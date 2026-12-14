import { describe, it, expect } from "vitest";
import {
  ScopeParamError, effectiveScope, isAiRead, parseScope, parseStoredScope, scopeItems, snapshotKey, withScope,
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

describe("isAiRead", () => {
  it("is true for a GET with scope=ai, also among other values", () => {
    expect(isAiRead("GET", "/api/feed", params("scope=ai"))).toBe(true);
    expect(isAiRead("GET", "/api/feed", params("scope=x&scope=ai"))).toBe(true);
  });

  it("is true for a GET under /api/ai", () => {
    expect(isAiRead("GET", "/api/ai/tagging", params(""))).toBe(true);
    expect(isAiRead("GET", "/api/ai", params(""))).toBe(true);
  });

  it("is false for World reads, look-alike paths and other methods", () => {
    expect(isAiRead("GET", "/api/feed", params(""))).toBe(false);
    expect(isAiRead("GET", "/api/feed", params("scope=AI"))).toBe(false);
    expect(isAiRead("GET", "/api/aim", params(""))).toBe(false);
    expect(isAiRead("POST", "/api/feed", params("scope=ai"))).toBe(false);
  });
});

describe("effectiveScope and parseStoredScope", () => {
  it("gives World to everyone but the admin", () => {
    expect(effectiveScope(false, "ai")).toBe("world");
    expect(effectiveScope(true, "ai")).toBe("ai");
    expect(effectiveScope(true, "world")).toBe("world");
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
