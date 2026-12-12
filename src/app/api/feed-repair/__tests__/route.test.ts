import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";
import { loadSources } from "@/lib/server/run-ingest";
import { isFetchableFeed } from "@/lib/feed-fetcher";

const approveCandidate = vi.fn();
const rejectCandidate = vi.fn();
const setHold = vi.fn();
const restoreAddress = vi.fn();
const searchNow = vi.fn();

vi.mock("@/lib/server/db", () => ({ getSql: () => ({}) }));
vi.mock("@/lib/server/feed-repair", () => ({
  approveCandidate: (...a: unknown[]) => approveCandidate(...a),
  rejectCandidate: (...a: unknown[]) => rejectCandidate(...a),
  setHold: (...a: unknown[]) => setHold(...a),
  restoreAddress: (...a: unknown[]) => restoreAddress(...a),
}));
vi.mock("@/lib/server/feed-repair-search", () => ({ searchNow: (...a: unknown[]) => searchNow(...a) }));

const { POST } = await import("../route");
const FILE = loadSources().filter(isFetchableFeed)[0];
const FEED = FILE.name;
const MOCKS = [approveCandidate, rejectCandidate, setHold, restoreAddress, searchNow];

function post(body: unknown): NextRequest {
  return new NextRequest("http://localhost/api/feed-repair", { method: "POST", body: JSON.stringify(body) });
}

async function send(body: unknown): Promise<{ status: number; json: unknown }> {
  const res = await POST(post(body));
  return { status: res.status, json: await res.json() };
}

describe("/api/feed-repair", () => {
  beforeEach(() => {
    process.env.DATABASE_URL = "postgres://fake";
    for (const fn of MOCKS) fn.mockReset();
  });
  afterEach(() => {
    delete process.env.DATABASE_URL;
  });

  it("runs a search and returns its counts", async () => {
    searchNow.mockResolvedValue({ total: 3, searched: 3, withOffer: 1, left: 0 });
    expect(await send({ action: "search" })).toEqual({ status: 200, json: { total: 3, searched: 3, withOffer: 1, left: 0 } });
  });

  it("refuses a search while activity is paused", async () => {
    searchNow.mockResolvedValue(null);
    expect(await send({ action: "search" })).toEqual({ status: 409, json: { error: "Activity is paused." } });
  });

  it("approves and rejects an address on offer, and says when it is no longer on offer", async () => {
    approveCandidate.mockResolvedValue(true);
    expect((await send({ action: "approve", source: FEED, url: "https://x.example/feed" })).status).toBe(200);
    expect(approveCandidate.mock.calls[0].slice(1, 4)).toEqual([FEED, "https://x.example/feed", FILE.url]);
    rejectCandidate.mockResolvedValue(false);
    expect(await send({ action: "reject", source: FEED, url: "https://x.example/feed" }))
      .toEqual({ status: 409, json: { error: "That address is no longer on offer, or another feed uses it." } });
  });

  it("restores the file's address, and says when the feed uses it already", async () => {
    restoreAddress.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    expect((await send({ action: "restore", source: FEED })).status).toBe(200);
    expect(restoreAddress.mock.calls[0][1]).toBe(FEED);
    expect(await send({ action: "restore", source: FEED }))
      .toEqual({ status: 409, json: { error: "This feed uses its address in sources-data.json already." } });
  });

  it("keeps, turns off and resumes a feed", async () => {
    for (const action of ["keep", "off", "resume"]) expect((await send({ action, source: FEED })).status).toBe(200);
    expect(setHold.mock.calls.map((c) => c.slice(1))).toEqual([[FEED, "kept"], [FEED, "off"], [FEED, null]]);
  });

  it("refuses a bad body before it touches the database", async () => {
    const bad = [null, [], { action: "delete", source: FEED }, { action: "keep", source: "No Such Feed" },
      { action: "keep" }, { action: "approve", source: FEED }, { action: "reject", source: FEED, url: 5 }];
    for (const body of bad) expect((await send(body)).status).toBe(400);
    expect((await POST(new NextRequest("http://localhost/api/feed-repair", { method: "POST", body: "{" }))).status).toBe(400);
    for (const fn of MOCKS) expect(fn).not.toHaveBeenCalled();
  });

  it("answers 503 without a database", async () => {
    delete process.env.DATABASE_URL;
    expect((await send({ action: "search" })).status).toBe(503);
  });
});
