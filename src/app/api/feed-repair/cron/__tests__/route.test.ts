import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";

const searchNow = vi.fn();
vi.mock("@/lib/server/db", () => ({ getSql: () => ({}) }));
vi.mock("@/lib/server/feed-repair-search", () => ({ searchNow: (...a: unknown[]) => searchNow(...a) }));

const { GET, POST } = await import("../route");

function req(method: string, headers: Record<string, string>): NextRequest {
  return new NextRequest("http://localhost/api/feed-repair/cron", { method, headers });
}

describe("/api/feed-repair/cron", () => {
  beforeEach(() => {
    process.env.DATABASE_URL = "postgres://fake";
    process.env.INGEST_SECRET = "key";
    process.env.CRON_SECRET = "cron";
    searchNow.mockReset().mockResolvedValue({ total: 2, searched: 2, withOffer: 0, left: 0 });
  });
  afterEach(() => {
    delete process.env.DATABASE_URL;
    delete process.env.INGEST_SECRET;
    delete process.env.CRON_SECRET;
  });

  it("runs the search with the ingest key or the cron secret", async () => {
    expect(await (await POST(req("POST", { "x-ingest-key": "key" }))).json()).toEqual({ total: 2, searched: 2, withOffer: 0, left: 0 });
    expect((await GET(req("GET", { authorization: "Bearer cron" }))).status).toBe(200);
    expect(searchNow).toHaveBeenCalledTimes(2);
  });

  it("refuses a request without the key", async () => {
    expect((await POST(req("POST", { "x-ingest-key": "wrong" }))).status).toBe(401);
    expect(searchNow).not.toHaveBeenCalled();
  });

  it("reports a paused site", async () => {
    searchNow.mockResolvedValue(null);
    expect(await (await POST(req("POST", { "x-ingest-key": "key" }))).json()).toEqual({ paused: true });
  });
});
