import { describe, it, expect } from "vitest";
import { parseSearchRun, runSummary } from "../useFeedRepair";
import { repairActions } from "@/components/status/RepairRow";
import type { FeedStatus } from "@/lib/server/feed-status";

function feed(over: Partial<FeedStatus>): FeedStatus {
  return {
    name: "A", category: "News", url: "https://a.example/rss", state: "silent",
    in7d: 0, in30d: 0, read30d: 0, lastArrivalAt: null, lastCheckedAt: "2026-12-12T08:00:00.000Z", lastOkAt: null,
    lastError: null, days: [], hold: null, replaced: false, approvedAt: null, searchedAt: null, searchNote: null, candidate: null,
    ...over,
  };
}

describe("runSummary", () => {
  it("says what the run searched, found and left", () => {
    expect(runSummary({ total: 0, searched: 0, withOffer: 0, left: 0 })).toBe("No feed needs a new address.");
    expect(runSummary({ total: 13, searched: 6, withOffer: 1, left: 7 }))
      .toBe("Searched 6 of 13 feeds. Found a working address for 1 feed. 7 feeds wait for the next search.");
  });
});

describe("parseSearchRun", () => {
  it("accepts the counts and throws on any other shape", () => {
    expect(parseSearchRun({ total: 1, searched: 1, withOffer: 0, left: 0 })).toEqual({ total: 1, searched: 1, withOffer: 0, left: 0 });
    for (const bad of [null, {}, { total: "1", searched: 1, withOffer: 0, left: 0 }]) {
      expect(() => parseSearchRun(bad)).toThrow("Unexpected search answer");
    }
  });
});

describe("repairActions", () => {
  const labels = (f: FeedStatus) => repairActions(f).map((b) => b.label);
  const candidate = { url: "https://a.example/feed", method: "path" as const, itemsIn7d: 3, newestItemAt: "2026-12-12T07:00:00.000Z", titles: [] };
  it("offers approve and reject only with an address on offer", () => {
    expect(labels(feed({ candidate }))).toEqual(["Use this address", "Not this one", "Keep as it is", "Turn off"]);
    expect(repairActions(feed({ candidate }))[0].req).toEqual({ action: "approve", source: "A", url: "https://a.example/feed" });
    expect(labels(feed({}))).toEqual(["Keep as it is", "Turn off"]);
  });
  it("hides approve while an approved address waits for its check", () => {
    expect(labels(feed({ candidate, replaced: true, approvedAt: "2026-12-12T09:00:00.000Z" })))
      .toEqual(["Keep as it is", "Turn off", "Use the original address"]);
  });
  it("lets a feed on an approved address go back to the file's address", () => {
    const replaced = { replaced: true, approvedAt: "2026-12-01T00:00:00.000Z" };
    expect(repairActions(feed({ ...replaced, state: "ok" }))).toEqual([{ label: "Use the original address", req: { action: "restore", source: "A" } }]);
    expect(labels(feed({ ...replaced, candidate }))).toEqual(["Use this address", "Not this one", "Keep as it is", "Turn off", "Use the original address"]);
    expect(labels(feed({ state: "ok" }))).toEqual([]);
  });
  it("undoes a hold", () => {
    expect(repairActions(feed({ state: "quiet", hold: "kept" }))).toEqual([{ label: "Undo keep", req: { action: "resume", source: "A" } }]);
    expect(repairActions(feed({ state: "off", hold: "off" }))).toEqual([{ label: "Turn on", req: { action: "resume", source: "A" } }]);
  });
});
