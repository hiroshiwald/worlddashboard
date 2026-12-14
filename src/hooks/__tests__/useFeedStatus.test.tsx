// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { parseFeedStatus, useFeedStatus } from "../useFeedStatus";

const feed = {
  name: "A", category: "News", url: "https://a.example/rss", state: "ok", in7d: 1, in30d: 2, read30d: 0,
  lastArrivalAt: "2026-12-10T09:00:00Z", lastCheckedAt: null, lastOkAt: null, lastError: null,
  days: [{ day: "2026-12-11", arrived: 1, checks: 2, failures: 0 }],
  hold: null, replaced: false, approvedAt: null, searchedAt: null, searchNote: null, candidate: null,
};
const candidate = { url: "https://a.example/feed", method: "link", itemsIn7d: 4, newestItemAt: "2026-12-10T09:00:00Z", titles: ["One"] };
const report = { now: "2026-12-11T00:00:00Z", lastRunAt: null, feeds: [feed] };

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("parseFeedStatus", () => {
  it("accepts a well-formed answer", () => {
    expect(parseFeedStatus(report)).toBe(report);
    const repaired = { ...report, feeds: [{ ...feed, state: "silent", hold: "kept", searchedAt: "2026-12-10T09:00:00Z", searchNote: "Found 1.", candidate }] };
    expect(parseFeedStatus(repaired)).toBe(repaired);
  });
  it("throws on a wrong shape", () => {
    const withFeed = (over: object) => ({ ...report, feeds: [{ ...feed, ...over }] });
    const bad = [
      null, {}, { ...report, feeds: {} }, { ...report, now: 5 }, { ...report, now: "x" }, { ...report, lastRunAt: 5 },
      withFeed({ name: 5 }), withFeed({ state: "great" }), withFeed({ in7d: "1" }), withFeed({ days: {} }),
      withFeed({ lastArrivalAt: "y" }), withFeed({ lastOkAt: 5 }), withFeed({ days: [{ day: "2026-12-11", arrived: "1", checks: 0, failures: 0 }] }),
      withFeed({ hold: "paused" }), withFeed({ replaced: "no" }), withFeed({ searchedAt: "z" }), withFeed({ searchNote: 5 }),
      withFeed({ hold: undefined }), withFeed({ candidate: { ...candidate, titles: [5] } }), withFeed({ candidate: { ...candidate, url: null } }),
      withFeed({ candidate: { ...candidate, newestItemAt: "z" } }),
    ];
    for (const answer of bad) {
      expect(() => parseFeedStatus(answer)).toThrow("Unexpected feed status answer");
    }
  });
});

describe("useFeedStatus", () => {
  async function loadWith(res: Response) {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(res));
    const { result } = renderHook(() => useFeedStatus(null, "world"));
    expect(result.current.load.status).toBe("loading");
    await waitFor(() => expect(result.current.load.status).not.toBe("loading"));
    return result.current.load;
  }

  it("asks for scope=ai in AI scope", async () => {
    const fetchFn = vi.fn().mockResolvedValue(new Response(JSON.stringify(report)));
    vi.stubGlobal("fetch", fetchFn);
    const { result } = renderHook(() => useFeedStatus(null, "ai"));
    await waitFor(() => expect(result.current.load.status).toBe("ready"));
    expect(fetchFn.mock.calls[0][0]).toBe("/api/feed-status?scope=ai");
  });

  it("is ready with the parsed report", async () => {
    expect(await loadWith(new Response(JSON.stringify(report)))).toEqual({ status: "ready", report });
  });
  it("says the database is not configured on 503", async () => {
    expect(await loadWith(new Response("{}", { status: 503 }))).toEqual({ status: "error", message: "The database is not configured yet." });
  });
  it("names the status of another failure", async () => {
    expect(await loadWith(new Response("{}", { status: 500 }))).toEqual({ status: "error", message: "Failed to load feed status (500)" });
  });
  it("fails on a malformed answer", async () => {
    expect(await loadWith(new Response("{}"))).toEqual({ status: "error", message: "Unexpected feed status answer" });
  });
  it("drops an older answer that arrives after a newer one", async () => {
    let answerFirst: (res: Response) => void = () => {};
    const first = new Promise<Response>((resolve) => { answerFirst = resolve; });
    const newer = { ...report, now: "2026-12-11T01:00:00Z" };
    vi.stubGlobal("fetch", vi.fn().mockReturnValueOnce(first).mockResolvedValueOnce(new Response(JSON.stringify(newer))));
    const { result } = renderHook(() => useFeedStatus(null, "world"));
    await act(() => result.current.reload());
    expect(result.current.load).toEqual({ status: "ready", report: newer });
    await act(async () => { answerFirst(new Response(JSON.stringify(report))); });
    expect(result.current.load).toEqual({ status: "ready", report: newer });
  });
});
