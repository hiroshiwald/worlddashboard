import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import type { SourceMeta } from "@/lib/types";

// Scope parsing at the boundary of /api/graph, /api/emerging and /api/feed-status.
const loadGraph = vi.fn();
const loadEmerging = vi.fn();
const loadFeedStatus = vi.fn();

vi.mock("@/lib/server/db", () => ({ getSql: () => "sql" }));
vi.mock("@/lib/server/graph", () => ({ loadGraph }));
vi.mock("@/lib/server/emerging", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/server/emerging")>()),
  loadEmerging,
}));
vi.mock("@/lib/server/feed-status", () => ({ loadFeedStatus }));
vi.mock("@/lib/server/run-ingest", () => ({
  loadSources: (): SourceMeta[] => [
    { name: "Wire", category: "World", type: "RSS", url: "https://wire.example/rss" } as SourceMeta,
    { name: "Lab Blog", category: "AI", type: "RSS", url: "https://lab.example/rss" } as SourceMeta,
    { name: "AI Notes", category: "AI", type: "Website", url: "https://notes.example" } as SourceMeta,
  ],
}));

const graphRoute = await import("../graph/route");
const emergingRoute = await import("../emerging/route");
const feedStatusRoute = await import("../feed-status/route");

function request(path: string): NextRequest {
  return new NextRequest(`http://localhost${path}`);
}

beforeEach(() => {
  process.env.DATABASE_URL = "postgres://fake";
  loadGraph.mockReset().mockResolvedValue({ nodes: [] });
  loadEmerging.mockReset().mockResolvedValue({ items: [] });
  loadFeedStatus.mockReset().mockResolvedValue({ feeds: [] });
});

describe("GET /api/graph scope", () => {
  it("passes ai=true for scope=ai and false without scope", async () => {
    await graphRoute.GET(request("/api/graph?scope=ai"));
    await graphRoute.GET(request("/api/graph"));
    expect(loadGraph.mock.calls.map((c) => c[2])).toEqual([true, false]);
  });

  it("400s on a scope other than ai", async () => {
    expect((await graphRoute.GET(request("/api/graph?scope=AI"))).status).toBe(400);
    expect(loadGraph).not.toHaveBeenCalled();
  });
});

describe("GET /api/emerging scope", () => {
  it("passes ai=true for scope=ai and false without scope", async () => {
    await emergingRoute.GET(request("/api/emerging?days=7&scope=ai"));
    await emergingRoute.GET(request("/api/emerging?days=7"));
    expect(loadEmerging.mock.calls.map((c) => [c[1], c[3]])).toEqual([[7, true], [7, false]]);
  });

  it("400s on a repeated scope", async () => {
    expect((await emergingRoute.GET(request("/api/emerging?scope=ai&scope=ai"))).status).toBe(400);
  });
});

describe("GET /api/feed-status scope", () => {
  it("scope=ai keeps only fetchable feeds in the AI category", async () => {
    await feedStatusRoute.GET(request("/api/feed-status?scope=ai"));
    expect(loadFeedStatus.mock.calls[0][1]).toEqual([{ name: "Lab Blog", category: "AI", url: "https://lab.example/rss" }]);
  });

  it("World keeps every fetchable feed", async () => {
    await feedStatusRoute.GET(request("/api/feed-status"));
    expect(loadFeedStatus.mock.calls[0][1].map((f: { name: string }) => f.name)).toEqual(["Wire", "Lab Blog"]);
  });

  it("400s on a scope other than ai", async () => {
    expect((await feedStatusRoute.GET(request("/api/feed-status?scope=world"))).status).toBe(400);
  });
});
