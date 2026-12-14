import { describe, it, expect } from "vitest";
import type { FeedStatus } from "@/lib/server/feed-status";
import { ageLabel, countByState, dayMark, dayTitle, emptyMessage, needsAction, nextSort, readPercent, needsNewAddress, reasonLine, searchLine, showsRepair, visibleFeeds, waitsForApprovedAddress } from "../status-logic";

function feed(over: Partial<FeedStatus>): FeedStatus {
  return {
    name: "Feed", category: "News", url: "https://f.example/rss", state: "ok",
    in7d: 0, in30d: 0, read30d: 0, lastArrivalAt: null, lastCheckedAt: null, lastOkAt: null, lastError: null, days: [],
    hold: null, replaced: false, approvedAt: null, searchedAt: null, searchNote: null, candidate: null,
    ...over,
  };
}

const feeds = [
  feed({ name: "Charlie", state: "ok", in30d: 50, category: "Tech" }),
  feed({ name: "Alpha", state: "broken", in30d: 5 }),
  feed({ name: "Bravo", state: "failing", in30d: 50 }),
  feed({ name: "Delta", state: "unchecked", in30d: 0 }),
];

describe("countByState", () => {
  it("counts every state and the total", () => {
    expect(countByState(feeds)).toEqual({ all: 4, broken: 1, silent: 0, failing: 1, unchecked: 1, quiet: 0, off: 0, ok: 1 });
  });
});

describe("visibleFeeds", () => {
  const names = (list: FeedStatus[]) => list.map((f) => f.name);
  it("puts broken feeds first by default", () => {
    expect(names(visibleFeeds(feeds, "all", "", { key: "state", desc: false }))).toEqual(["Alpha", "Bravo", "Delta", "Charlie"]);
  });
  it("sorts numbers high to low with names breaking ties", () => {
    expect(names(visibleFeeds(feeds, "all", "", { key: "in30d", desc: true }))).toEqual(["Bravo", "Charlie", "Alpha", "Delta"]);
  });
  it("keeps one state, and matches the search on name or category", () => {
    expect(names(visibleFeeds(feeds, "broken", "", { key: "name", desc: false }))).toEqual(["Alpha"]);
    expect(names(visibleFeeds(feeds, "all", " tech ", { key: "name", desc: false }))).toEqual(["Charlie"]);
    expect(names(visibleFeeds(feeds, "all", "brav", { key: "name", desc: false }))).toEqual(["Bravo"]);
  });
});

describe("nextSort", () => {
  it("turns the direction on the same column and starts numbers high to low", () => {
    expect(nextSort({ key: "in7d", desc: true }, "in7d")).toEqual({ key: "in7d", desc: false });
    expect(nextSort({ key: "state", desc: false }, "read30d")).toEqual({ key: "read30d", desc: true });
    expect(nextSort({ key: "in7d", desc: true }, "name")).toEqual({ key: "name", desc: false });
  });
});

describe("reasonLine", () => {
  it("names the last success and the error of a broken feed", () => {
    expect(reasonLine(feed({ state: "broken", lastOkAt: "2026-12-03T08:00:00Z", lastError: "HTTP 403" }))).toBe("No successful fetch since Dec 3. HTTP 403");
    expect(reasonLine(feed({ state: "broken", lastError: "HTTP 404" }))).toBe("No successful fetch on record. HTTP 404");
  });
  it("names the error of a failing feed and nothing for others", () => {
    expect(reasonLine(feed({ state: "failing", lastError: "Request timed out" }))).toBe("Last fetch failed: Request timed out");
    expect(reasonLine(feed({ state: "ok" }))).toBeNull();
    expect(reasonLine(feed({ state: "unchecked" }))).toBeNull();
  });
  it("says when the last article came for silent and kept feeds, and that an off feed is not fetched", () => {
    expect(reasonLine(feed({ state: "silent", lastArrivalAt: "2026-11-20T08:00:00Z" }))).toBe("No new article since Nov 20.");
    expect(reasonLine(feed({ state: "silent" }))).toBe("No new article in 30 days.");
    expect(reasonLine(feed({ state: "quiet" }))).toBe("Kept as it is. No new article in 30 days.");
    expect(reasonLine(feed({ state: "off", lastError: "HTTP 404" }))).toBe("Turned off: not fetched.");
  });
});

describe("ageLabel and emptyMessage", () => {
  const now = "2026-12-11T12:00:00Z";
  it("measures age from the server time", () => {
    expect(ageLabel("2026-12-11T11:59:30Z", now)).toBe("just now");
    expect(ageLabel("2026-12-11T12:00:30Z", now)).toBe("just now");
    expect(ageLabel("2026-12-11T11:46:00Z", now)).toBe("14 min ago");
    expect(ageLabel("2026-12-11T09:00:00Z", now)).toBe("3 h ago");
    expect(ageLabel("2026-12-06T11:00:00Z", now)).toBe("5 d ago");
  });
  it("moves to the next unit at 60 minutes and at 24 hours", () => {
    expect(ageLabel("2026-12-11T11:01:00Z", now)).toBe("59 min ago");
    expect(ageLabel("2026-12-11T11:00:00Z", now)).toBe("1 h ago");
    expect(ageLabel("2026-12-10T12:01:00Z", now)).toBe("23 h ago");
    expect(ageLabel("2026-12-10T12:00:00Z", now)).toBe("1 d ago");
  });
  it("names the search text when there is one", () => {
    expect(emptyMessage("  ", "world", 3)).toBe("No feeds match this filter.");
    expect(emptyMessage(" reuters ", "world", 3)).toBe("No feeds match \u201Creuters\u201D.");
    expect(emptyMessage("", "world", 0)).toBe("No feeds match this filter.");
    expect(emptyMessage("", "ai", 2)).toBe("No feeds match this filter.");
    expect(emptyMessage("", "ai", 0)).toBe("No AI feeds: the source list has no feed with category AI.");
  });
});

describe("needsAction", () => {
  it("is true for broken, silent and failing feeds only", () => {
    expect(["broken", "silent", "failing", "unchecked", "quiet", "off", "ok"].filter((s) => needsAction(s as FeedStatus["state"]))).toEqual(["broken", "silent", "failing"]);
  });
});

describe("readPercent", () => {
  it("rounds the read share, and is null with no arrivals", () => {
    expect(readPercent(feed({ in30d: 3, read30d: 1 }))).toBe(33);
    expect(readPercent(feed({ in30d: 0, read30d: 0 }))).toBeNull();
  });
});

describe("dayMark and dayTitle", () => {
  it("marks days by their failed share", () => {
    expect(dayMark({ day: "2026-12-01", arrived: 0, checks: 0, failures: 0 })).toBe("none");
    expect(dayMark({ day: "2026-12-01", arrived: 0, checks: 4, failures: 1 })).toBe("some");
    expect(dayMark({ day: "2026-12-01", arrived: 0, checks: 4, failures: 4 })).toBe("all");
  });
  it("describes a day", () => {
    expect(dayTitle({ day: "2026-12-01", arrived: 1, checks: 4, failures: 1 })).toBe("Dec 1: 1 new article, 1 of 4 fetches failed");
    expect(dayTitle({ day: "2026-12-01", arrived: 2, checks: 0, failures: 0 })).toBe("Dec 1: 2 new articles, no fetch results");
  });
});

describe("repair helpers", () => {
  it("waits for an approved address until a check runs after the approval", () => {
    const approved = { replaced: true, approvedAt: "2026-12-12T07:30:00.000Z" };
    expect(waitsForApprovedAddress(feed({ ...approved, lastCheckedAt: "2026-12-12T07:00:00.000Z" }))).toBe(true);
    expect(waitsForApprovedAddress(feed({ ...approved, lastCheckedAt: null }))).toBe(true);
    expect(waitsForApprovedAddress(feed({ ...approved, lastCheckedAt: "2026-12-12T08:00:00.000Z" }))).toBe(false);
    expect(waitsForApprovedAddress(feed({ replaced: false, approvedAt: "2026-12-12T07:30:00.000Z" }))).toBe(false);
  });
  it("shows repair actions for broken, silent, kept and turned-off feeds", () => {
    expect(["broken", "silent", "failing", "ok"].map((state) => showsRepair(feed({ state: state as FeedStatus["state"] })))).toEqual([true, true, false, false]);
    expect(showsRepair(feed({ state: "ok", hold: "kept" }))).toBe(true);
    expect(showsRepair(feed({ state: "off", hold: "off" }))).toBe(true);
    expect(showsRepair(feed({ state: "ok", replaced: true, approvedAt: "2026-12-01T00:00:00.000Z" }))).toBe(true);
  });
  it("needs a new address when broken or silent, not held, and not waiting for an approved address's check", () => {
    expect(needsNewAddress(feed({ state: "broken", lastCheckedAt: "2026-12-12T08:00:00.000Z" }))).toBe(true);
    expect(needsNewAddress(feed({ state: "silent", lastCheckedAt: "2026-12-12T08:00:00.000Z" }))).toBe(true);
    expect(needsNewAddress(feed({ state: "failing" }))).toBe(false);
    expect(needsNewAddress(feed({ state: "silent", hold: "kept" }))).toBe(false);
    expect(needsNewAddress(feed({ state: "silent", replaced: true, approvedAt: "2026-12-12T09:00:00.000Z", lastCheckedAt: "2026-12-12T08:00:00.000Z" }))).toBe(false);
  });
  it("says when the last search ran and what it found", () => {
    const now = "2026-12-12T12:00:00.000Z";
    expect(searchLine(feed({}), now)).toBe("Not searched yet.");
    expect(searchLine(feed({ searchedAt: "2026-12-12T09:00:00.000Z", searchNote: "Found 0." }), now)).toBe("Searched 3 h ago. Found 0.");
  });
});
