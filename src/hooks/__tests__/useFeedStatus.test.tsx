// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { parseFeedStatus, useFeedStatus } from "../useFeedStatus";

const feed = { name: "A", state: "ok", in7d: 1, in30d: 2, read30d: 0, days: [] };
const report = { now: "2026-12-11T00:00:00Z", lastRunAt: null, feeds: [feed] };

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("parseFeedStatus", () => {
  it("accepts a well-formed answer", () => {
    expect(parseFeedStatus(report)).toBe(report);
  });
  it("throws on a wrong shape", () => {
    for (const bad of [null, {}, { now: "x", feeds: {} }, { now: "x", feeds: [{ ...feed, state: "great" }] }, { now: "x", feeds: [{ ...feed, in7d: "1" }] }]) {
      expect(() => parseFeedStatus(bad)).toThrow("Unexpected feed status answer");
    }
  });
});

describe("useFeedStatus", () => {
  async function loadWith(res: Response) {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(res));
    const { result } = renderHook(() => useFeedStatus());
    expect(result.current.load.status).toBe("loading");
    await waitFor(() => expect(result.current.load.status).not.toBe("loading"));
    return result.current.load;
  }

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
});
