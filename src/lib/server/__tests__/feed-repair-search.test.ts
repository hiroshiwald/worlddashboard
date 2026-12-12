import { describe, it, expect } from "vitest";
import { searchQueue } from "../feed-repair-search";
import type { FeedStatus } from "../feed-status";

function feed(name: string, over: Partial<FeedStatus> = {}): FeedStatus {
  return {
    name, category: "News", url: `https://${name}.example/rss`, state: "silent",
    in7d: 0, in30d: 0, read30d: 0, lastArrivalAt: null, lastCheckedAt: "2026-12-12T07:00:00.000Z",
    lastOkAt: null, lastError: null, days: [], hold: null, replaced: false, approvedAt: null,
    searchedAt: null, searchNote: null, candidate: null, ...over,
  };
}

describe("searchQueue", () => {
  it("takes broken and silent feeds, never searched first, then the oldest search", () => {
    const feeds = [
      feed("ok", { state: "ok" }),
      feed("failing", { state: "failing" }),
      feed("unchecked", { state: "unchecked" }),
      feed("late", { searchedAt: "2026-12-11T00:00:00.000Z" }),
      feed("early", { state: "broken", searchedAt: "2026-12-10T00:00:00.000Z" }),
      feed("new-b"),
      feed("new-a", { state: "broken" }),
    ];
    expect(searchQueue(feeds).map((f) => f.name)).toEqual(["new-a", "new-b", "early", "late"]);
  });
  it("skips feeds the admin kept or turned off", () => {
    expect(searchQueue([feed("kept", { hold: "kept" }), feed("off", { hold: "off" })])).toEqual([]);
  });
  it("skips a feed whose approved address has not been checked yet", () => {
    const waiting = feed("waiting", { replaced: true, approvedAt: "2026-12-12T07:30:00.000Z" });
    const checked = feed("checked", { replaced: true, approvedAt: "2026-12-12T06:00:00.000Z" });
    const never = feed("never", { replaced: true, approvedAt: "2026-12-12T06:00:00.000Z", lastCheckedAt: null });
    expect(searchQueue([waiting, checked, never]).map((f) => f.name)).toEqual(["checked"]);
  });
});
