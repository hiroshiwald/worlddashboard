// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import StatusTab from "../StatusTab";
import type { FeedStatus, FeedStatusReport } from "@/lib/server/feed-status";

const NOW = "2026-12-11T12:00:00.000Z";

function feed(over: Partial<FeedStatus>): FeedStatus {
  return {
    name: "Feed", category: "News", url: "https://f.example/rss", state: "ok",
    in7d: 3, in30d: 9, read30d: 1, lastArrivalAt: "2026-12-11T11:00:00.000Z", lastCheckedAt: NOW, lastOkAt: NOW,
    lastError: null, days: [{ day: "2026-12-11", arrived: 3, checks: 2, failures: 0 }],
    hold: null, replaced: false, decidedAt: null, searchedAt: null, searchNote: null, candidate: null,
    ...over,
  };
}

function report(over: Partial<FeedStatusReport> = {}): FeedStatusReport {
  return {
    now: NOW,
    lastRunAt: "2026-12-11T11:50:00.000Z",
    feeds: [
      feed({ name: "Good Feed" }),
      feed({ name: "Bad Feed", state: "broken", lastOkAt: null, lastError: "HTTP 404" }),
    ],
    ...over,
  };
}

function answer(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status });
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("StatusTab", () => {
  it("shows loading, then the feeds with the broken one first and its reason", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2027-01-01T00:00:00Z")); // the browser clock must not set the ages
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(answer(report())));
    render(<StatusTab dark={false} searchQuery="" dataVersion={null} />);
    expect(screen.getByText("Loading feed status…")).toBeTruthy();
    await screen.findByText("Bad Feed");
    const names = screen.getAllByRole("row").slice(1).map((r) => r.querySelector("a")?.textContent);
    expect(names).toEqual(["Bad Feed", "Good Feed"]);
    expect(screen.getByText("No successful fetch on record. HTTP 404")).toBeTruthy();
    expect(screen.getByText(/Last collection run 10 min ago\./).textContent).not.toContain("No run since then");
    expect(screen.getAllByText("1 h ago")).toHaveLength(2);
    expect(screen.queryByText("No feeds match this filter.")).toBeNull();
  });

  it("filters by state", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(answer(report())));
    render(<StatusTab dark={false} searchQuery="" dataVersion={null} />);
    fireEvent.click(await screen.findByRole("button", { name: "OK 1" }));
    expect(screen.queryByText("Bad Feed")).toBeNull();
    expect(screen.getByText("Good Feed")).toBeTruthy();
  });

  it("shows an error with Retry; Retry shows loading, then the feeds", async () => {
    let answerRetry: (res: Response) => void = () => {};
    const retried = new Promise<Response>((resolve) => { answerRetry = resolve; });
    const fetchMock = vi.fn().mockResolvedValueOnce(answer({ error: "x" }, 500)).mockReturnValueOnce(retried);
    vi.stubGlobal("fetch", fetchMock);
    render(<StatusTab dark={false} searchQuery="" dataVersion={null} />);
    expect((await screen.findByRole("alert")).textContent).toBe("Could not load feed status: Failed to load feed status (500)");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText("Loading feed status…")).toBeTruthy();
    answerRetry(answer(report()));
    await screen.findByText("Bad Feed");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("reloads when the dashboard data changes, and keeps the old report on screen until then", async () => {
    let answerReload: (res: Response) => void = () => {};
    const reloaded = new Promise<Response>((resolve) => { answerReload = resolve; });
    const fetchMock = vi.fn().mockResolvedValueOnce(answer(report())).mockReturnValueOnce(reloaded);
    vi.stubGlobal("fetch", fetchMock);
    const { rerender } = render(<StatusTab dark={false} searchQuery="" dataVersion="2026-12-11T11:50:00.000Z" />);
    await screen.findByText("Bad Feed");
    rerender(<StatusTab dark={false} searchQuery="" dataVersion="2026-12-11T12:20:00.000Z" />);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(screen.getByText("Bad Feed")).toBeTruthy();
    answerReload(answer(report({ feeds: [feed({ name: "New Feed" })] })));
    await screen.findByText("New Feed");
    expect(screen.queryByText("Bad Feed")).toBeNull();
  });

  it("names the search text when no feed matches", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(answer(report())));
    render(<StatusTab dark={false} searchQuery="zzz" dataVersion={null} />);
    expect(await screen.findByText("No feeds match “zzz”.")).toBeTruthy();
  });

  it("says when no run has recorded fetch results", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(answer(report({ lastRunAt: null }))));
    render(<StatusTab dark={false} searchQuery="" dataVersion={null} />);
    expect(await screen.findByText(/No collection run has recorded fetch results yet/)).toBeTruthy();
  });

  it("warns when the last run is more than an hour old", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(answer(report({ lastRunAt: "2026-12-11T10:00:00.000Z" }))));
    render(<StatusTab dark={false} searchQuery="" dataVersion={null} />);
    expect((await screen.findByText(/Last collection run 2 h ago\./)).textContent).toContain("No run since then");
  });
});
