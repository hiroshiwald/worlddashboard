import { describe, it, expect } from "vitest";
import {
  BROKEN_AFTER_MS, SILENT_AFTER_MS, STATUS_DAYS, buildFeedStatus, chartDays, classifyFeed, classifyFetch, parseReadLink, toFeedChecks,
} from "../feed-status";
import type { FeedDiagnostic } from "../../types";
import sourcesData from "../../sources-data.json";
import { isFetchableFeed } from "../../feed-fetcher";

function diag(over: Partial<FeedDiagnostic>): FeedDiagnostic {
  return { sourceName: "A", sourceUrl: "https://a.example/rss", phase: "direct", durationMs: 10, ...over };
}

describe("toFeedChecks", () => {
  it("records a fetch, a failure and a stale serve; skips a fresh cache hit", () => {
    const checks = toFeedChecks([
      diag({ sourceName: "Fetched" }),
      diag({ sourceName: "Relayed", phase: "relay" }),
      diag({ sourceName: "Failed", phase: "failed", error: "HTTP 403" }),
      diag({ sourceName: "Stale", phase: "failed", error: "Request timed out", fromCache: true }),
      diag({ sourceName: "Cached", fromCache: true, durationMs: 0 }),
      diag({ sourceName: "NoReason", phase: "failed" }),
      diag({ sourceName: "Quiet", phase: "failed", error: "No items from the last 7 days", errorType: "no_recent_items" }),
    ]);
    expect(checks).toEqual([
      { sourceName: "Fetched", ok: true, error: null },
      { sourceName: "Relayed", ok: true, error: null },
      { sourceName: "Failed", ok: false, error: "HTTP 403" },
      { sourceName: "Stale", ok: false, error: "Request timed out" },
      { sourceName: "NoReason", ok: false, error: "Unknown error" },
      { sourceName: "Quiet", ok: true, error: null },
    ]);
  });

  it("can rely on unique feed names: the day row upsert takes each name once", () => {
    const names = sourcesData.filter((s) => isFetchableFeed(s)).map((s) => s.name);
    expect(new Set(names).size).toBe(names.length);
  });
});

describe("classifyFetch", () => {
  const t = 1_000_000_000_000;
  it("is unchecked with no check", () => expect(classifyFetch(null, null)).toBe("unchecked"));
  it("is ok when the last check succeeded", () => expect(classifyFetch(t, t)).toBe("ok"));
  it("is failing when a success is less than a day before the last check", () => {
    expect(classifyFetch(t, t - BROKEN_AFTER_MS + 1)).toBe("failing");
  });
  it("is broken at a day without success, or with no success at all", () => {
    expect(classifyFetch(t, t - BROKEN_AFTER_MS)).toBe("broken");
    expect(classifyFetch(t, null)).toBe("broken");
  });
});

describe("classifyFeed", () => {
  const t = 1_000_000_000_000;
  const recent = t - SILENT_AFTER_MS + 1;
  const old = t - SILENT_AFTER_MS;
  it("is ok or failing while articles arrive", () => {
    expect(classifyFeed({ lastChecked: t, lastOk: t, lastArrival: recent }, null)).toBe("ok");
    expect(classifyFeed({ lastChecked: t, lastOk: t - 1, lastArrival: recent }, null)).toBe("failing");
  });
  it("is silent when fetches work but no article arrived in 7 days before the last check", () => {
    expect(classifyFeed({ lastChecked: t, lastOk: t, lastArrival: old }, null)).toBe("silent");
    expect(classifyFeed({ lastChecked: t, lastOk: t, lastArrival: null }, null)).toBe("silent");
    expect(classifyFeed({ lastChecked: t, lastOk: t - 1, lastArrival: null }, null)).toBe("silent");
  });
  it("is quiet when the admin kept a silent feed, and keeps the fetch state otherwise", () => {
    expect(classifyFeed({ lastChecked: t, lastOk: t, lastArrival: old }, "kept")).toBe("quiet");
    expect(classifyFeed({ lastChecked: t, lastOk: t, lastArrival: recent }, "kept")).toBe("ok");
    expect(classifyFeed({ lastChecked: t, lastOk: null, lastArrival: null }, "kept")).toBe("broken");
  });
  it("is broken or unchecked before any arrival rule", () => {
    expect(classifyFeed({ lastChecked: t, lastOk: null, lastArrival: recent }, null)).toBe("broken");
    expect(classifyFeed({ lastChecked: null, lastOk: null, lastArrival: recent }, null)).toBe("unchecked");
  });
  it("is off when the admin turned it off, whatever the fetches say", () => {
    expect(classifyFeed({ lastChecked: t, lastOk: t, lastArrival: recent }, "off")).toBe("off");
    expect(classifyFeed({ lastChecked: null, lastOk: null, lastArrival: null }, "off")).toBe("off");
  });
});

describe("chartDays", () => {
  it("lists the UTC days that end today, oldest first", () => {
    const days = chartDays(new Date("2026-12-11T23:30:00-05:00")); // 04:30 UTC on Dec 12
    expect(days).toHaveLength(STATUS_DAYS);
    expect(days[0]).toBe("2026-11-13");
    expect(days[STATUS_DAYS - 1]).toBe("2026-12-12");
  });
});

describe("parseReadLink", () => {
  it("accepts an http(s) link as the feed stored it", () => {
    expect(parseReadLink({ link: "https://a.example/story?id=1" })).toBe("https://a.example/story?id=1");
    expect(parseReadLink({ link: "http://a.example/x" })).toBe("http://a.example/x");
    expect(parseReadLink({ link: "https://a.example/with space" })).toBe("https://a.example/with space");
    expect(parseReadLink({ link: "https://a.example/\u{1F600}" })).toBe("https://a.example/\u{1F600}");
  });
  it("refuses other bodies", () => {
    for (const body of [null, "x", {}, { link: 5 }, { link: "" }, { link: "javascript:alert(1)" }, { link: "/relative" },
      { link: `https://a.example/${"x".repeat(8192)}` }, { link: "http://a.example/\u0000b" },
      { link: "http://a.example/\ud800b" }]) {
      expect(parseReadLink(body)).toBeNull();
    }
  });
});

describe("buildFeedStatus", () => {
  const now = new Date("2026-12-11T12:00:00Z");
  const feeds = [
    { name: "Good", category: "News", url: "https://good.example/rss" },
    { name: "Bad", category: "Defense", url: "https://bad.example/rss" },
    { name: "New", category: "Tech", url: "https://new.example/rss" },
  ];
  const articleRows = [
    { source_name: "Good", day: "2026-12-11", arrived: 5, arrived_7d: 5, read: 2, last_arrival_at: new Date("2026-12-11T11:00:00Z") },
    { source_name: "Good", day: "2026-12-01", arrived: 3, arrived_7d: 0, read: 1, last_arrival_at: "2026-12-01T09:00:00Z" },
    { source_name: "Bad", day: "2026-12-02", arrived: 4, arrived_7d: 0, read: 0, last_arrival_at: "2026-12-02T08:00:00Z" },
    { source_name: "Removed", day: "2026-12-11", arrived: 9, arrived_7d: 9, read: 9, last_arrival_at: "2026-12-11T10:00:00Z" },
  ];
  const checkRows = [
    { source_name: "Good", day: "2026-12-11", checks: 20, failures: 1, last_checked_at: "2026-12-11T11:37:00Z", last_ok_at: "2026-12-11T11:37:00Z", last_error: "Request timed out" },
    { source_name: "Bad", day: "2026-12-02", checks: 40, failures: 10, last_checked_at: "2026-12-02T23:37:00Z", last_ok_at: "2026-12-02T08:07:00Z", last_error: "HTTP 500" },
    { source_name: "Bad", day: "2026-12-11", checks: 20, failures: 20, last_checked_at: "2026-12-11T11:37:00Z", last_ok_at: null, last_error: "HTTP 403" },
  ];
  const none = { repairs: new Map(), offered: new Map() };
  const [good, bad, fresh] = buildFeedStatus(feeds, { articles: articleRows, checks: checkRows, ...none }, now);

  it("sums arrivals and reads per feed and ignores sources not in the list", () => {
    expect(good).toMatchObject({ state: "ok", in7d: 5, in30d: 8, read30d: 3, lastArrivalAt: "2026-12-11T11:00:00.000Z", lastError: null });
  });
  it("marks a feed broken with its newest error and last success", () => {
    expect(bad).toMatchObject({ state: "broken", in30d: 4, lastOkAt: "2026-12-02T08:07:00.000Z", lastError: "HTTP 403", lastCheckedAt: "2026-12-11T11:37:00.000Z" });
  });
  it("fills every chart day, with zeros on days without rows", () => {
    expect(bad.days).toHaveLength(STATUS_DAYS);
    expect(bad.days.find((d) => d.day === "2026-12-02")).toEqual({ day: "2026-12-02", arrived: 4, checks: 40, failures: 10 });
    expect(bad.days.find((d) => d.day === "2026-12-05")).toEqual({ day: "2026-12-05", arrived: 0, checks: 0, failures: 0 });
  });
  it("shows a feed with no rows as unchecked", () => {
    expect(fresh).toMatchObject({ state: "unchecked", in30d: 0, lastArrivalAt: null, lastCheckedAt: null });
  });
  it("fails loudly on an invalid timestamp", () => {
    const rows = [{ ...checkRows[0], last_checked_at: "not a date" }];
    expect(() => buildFeedStatus(feeds, { articles: [], checks: rows, ...none }, now)).toThrow(/invalid timestamp/);
  });
  it("carries the repair: the approved address, the hold, the search and the best offer", () => {
    const offer = { url: "https://bad.example/feed", method: "link" as const, itemsIn7d: 4, newestItemAt: "2026-12-11T10:00:00.000Z", titles: ["T"] };
    const repairs = new Map([
      ["Good", { url: "https://good.example/new", replaces: "https://good.example/rss", approvedAt: "2026-12-10T00:00:00.000Z", hold: null, searchedAt: null, searchNote: null }],
      ["Bad", { url: null, replaces: null, approvedAt: null, hold: "kept" as const, searchedAt: "2026-12-11T05:00:00.000Z", searchNote: "Found 1." }],
      ["New", { url: "https://n.example/x", replaces: "https://n.example/changed-since", approvedAt: "2026-12-10T00:00:00.000Z", hold: null, searchedAt: null, searchNote: null }],
    ]);
    const rows = { articles: articleRows, checks: checkRows, repairs, offered: new Map([["Bad", [offer]]]) };
    const [g, b, n] = buildFeedStatus(feeds, rows, now);
    expect(g).toMatchObject({ url: "https://good.example/new", replaced: true, approvedAt: "2026-12-10T00:00:00.000Z", candidate: null, hold: null });
    expect(b).toMatchObject({ url: "https://bad.example/rss", replaced: false, hold: "kept", state: "broken", searchNote: "Found 1.", candidate: offer });
    expect(n).toMatchObject({ replaced: false, approvedAt: null, hold: null, searchedAt: null, searchNote: null, candidate: null }); // the file changed: its address wins
  });
});
