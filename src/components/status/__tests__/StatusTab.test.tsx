// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import StatusTab from "../StatusTab";
import { AdminProvider } from "@/components/AdminContext";
import type { FeedStatus, FeedStatusReport } from "@/lib/server/feed-status";

const NOW = "2026-12-11T12:00:00.000Z";

function feed(over: Partial<FeedStatus>): FeedStatus {
  return {
    name: "Feed", category: "News", url: "https://f.example/rss", state: "ok",
    in7d: 3, in30d: 9, read30d: 1, lastArrivalAt: "2026-12-11T11:00:00.000Z", lastCheckedAt: NOW, lastOkAt: NOW,
    lastError: null, days: [{ day: "2026-12-11", arrived: 3, checks: 2, failures: 0 }],
    hold: null, replaced: false, approvedAt: null, searchedAt: null, searchNote: null, candidate: null,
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
    render(<StatusTab scope="world" dark={false} searchQuery="" dataVersion={null} />);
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
    render(<StatusTab scope="world" dark={false} searchQuery="" dataVersion={null} />);
    fireEvent.click(await screen.findByRole("button", { name: "OK 1" }));
    expect(screen.queryByText("Bad Feed")).toBeNull();
    expect(screen.getByText("Good Feed")).toBeTruthy();
  });

  it("shows an error with Retry; Retry shows loading, then the feeds", async () => {
    let answerRetry: (res: Response) => void = () => {};
    const retried = new Promise<Response>((resolve) => { answerRetry = resolve; });
    const fetchMock = vi.fn().mockResolvedValueOnce(answer({ error: "x" }, 500)).mockReturnValueOnce(retried);
    vi.stubGlobal("fetch", fetchMock);
    render(<StatusTab scope="world" dark={false} searchQuery="" dataVersion={null} />);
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
    const { rerender } = render(<StatusTab scope="world" dark={false} searchQuery="" dataVersion="2026-12-11T11:50:00.000Z" />);
    await screen.findByText("Bad Feed");
    rerender(<StatusTab scope="world" dark={false} searchQuery="" dataVersion="2026-12-11T12:20:00.000Z" />);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(screen.getByText("Bad Feed")).toBeTruthy();
    answerReload(answer(report({ feeds: [feed({ name: "New Feed" })] })));
    await screen.findByText("New Feed");
    expect(screen.queryByText("Bad Feed")).toBeNull();
  });

  it("names the search text when no feed matches", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(answer(report())));
    render(<StatusTab scope="world" dark={false} searchQuery="zzz" dataVersion={null} />);
    expect(await screen.findByText("No feeds match “zzz”.")).toBeTruthy();
  });

  it("says when no run has recorded fetch results", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(answer(report({ lastRunAt: null }))));
    render(<StatusTab scope="world" dark={false} searchQuery="" dataVersion={null} />);
    expect(await screen.findByText(/No collection run has recorded fetch results yet/)).toBeTruthy();
  });

  it("warns when the last run is more than an hour old", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(answer(report({ lastRunAt: "2026-12-11T10:00:00.000Z" }))));
    render(<StatusTab scope="world" dark={false} searchQuery="" dataVersion={null} />);
    expect((await screen.findByText(/Last collection run 2 h ago\./)).textContent).toContain("No run since then");
  });
});

describe("StatusTab for the admin", () => {
  const offer = { url: "https://bad.example/feed", method: "link" as const, itemsIn7d: 12, newestItemAt: "2026-12-11T09:00:00.000Z", titles: ["Talks resume", "Port reopens"] };

  function repairReport(): FeedStatusReport {
    return report({
      feeds: [
        feed({ name: "Good Feed" }),
        feed({ name: "Bad Feed", state: "broken", lastOkAt: null, lastError: "HTTP 404", candidate: offer, searchedAt: "2026-12-11T11:00:00.000Z" }),
        feed({ name: "Quiet Feed", state: "silent", lastArrivalAt: null, searchedAt: "2026-12-11T10:00:00.000Z", searchNote: "None of 8 addresses gave articles from the last 7 days." }),
        feed({ name: "Kept Feed", state: "quiet", hold: "kept" }),
        feed({ name: "Moved Feed", url: "https://moved.example/feed", replaced: true, approvedAt: "2026-12-09T12:00:00.000Z" }),
        feed({ name: "Waiting Feed", state: "silent", replaced: true, approvedAt: "2026-12-11T12:00:00.000Z", lastCheckedAt: "2026-12-11T11:50:00.000Z" }),
      ],
    });
  }

  function renderAdmin() {
    render(<AdminProvider value={true}><StatusTab scope="world" dark={false} searchQuery="" dataVersion={null} /></AdminProvider>);
  }

  function posts(fetchMock: ReturnType<typeof vi.fn>): unknown[] {
    return fetchMock.mock.calls.filter((c) => c[0] === "/api/feed-repair").map((c) => JSON.parse(c[1].body));
  }

  it("shows a visitor no repair actions", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(answer(repairReport())));
    render(<StatusTab scope="world" dark={false} searchQuery="" dataVersion={null} />);
    await screen.findByText("Bad Feed");
    expect(screen.queryByRole("button", { name: "Use this address" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Search for new addresses" })).toBeNull();
  });

  it("offers the address a search found, the last search of a feed with none, and Undo keep", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(answer(repairReport())));
    renderAdmin();
    await screen.findByText("Bad Feed");
    expect(screen.getByRole("link", { name: "https://bad.example/feed" })).toBeTruthy();
    expect(screen.getByText(/^Found a working address 1 h ago:/)).toBeTruthy();
    expect(screen.getByText("Uses the address approved 2 d ago: https://moved.example/feed")).toBeTruthy();
    expect(screen.getByText(/^New address approved: .*The next collection run checks it\.$/)).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Use the original address" })).toHaveLength(2);
    expect(screen.getByText(/12 articles in 7 days, newest 3 h ago\. Found in a feed link on the publisher's home page\./)).toBeTruthy();
    expect(screen.getByText("Latest: \u201CTalks resume\u201D \u00B7 \u201CPort reopens\u201D")).toBeTruthy();
    expect(screen.getByText("Searched 2 h ago. None of 8 addresses gave articles from the last 7 days.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Undo keep" })).toBeTruthy();
    expect(screen.getByText("2 feeds need a new address. A search also runs every day.")).toBeTruthy();
  });

  it("approves an address, then reloads the report", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url === "/api/feed-repair") return answer({ ok: true });
      return answer(repairReport());
    });
    vi.stubGlobal("fetch", fetchMock);
    renderAdmin();
    fireEvent.click(await screen.findByRole("button", { name: "Use this address" }));
    await waitFor(() => expect(fetchMock.mock.calls.filter((c) => c[0] === "/api/feed-status")).toHaveLength(2));
    expect(posts(fetchMock)).toEqual([{ action: "approve", source: "Bad Feed", url: "https://bad.example/feed" }]);
  });

  it("shows a refused action under the feed's row and reloads the report", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url === "/api/feed-repair") return answer({ error: "That address is no longer on offer." }, 409);
      return answer(repairReport());
    });
    vi.stubGlobal("fetch", fetchMock);
    renderAdmin();
    fireEvent.click(await screen.findByRole("button", { name: "Not this one" }));
    expect((await screen.findByRole("alert")).textContent).toBe("That address is no longer on offer.");
    await waitFor(() => expect(fetchMock.mock.calls.filter((c) => c[0] === "/api/feed-status")).toHaveLength(2));
  });

  it("keeps the actions disabled until the reloaded report is on screen", async () => {
    let finishReload: (res: Response) => void = () => {};
    const reloaded = new Promise<Response>((resolve) => { finishReload = resolve; });
    let statusCalls = 0;
    vi.stubGlobal("fetch", vi.fn((url: string) => {
      if (url === "/api/feed-repair") return Promise.resolve(answer({ ok: true }));
      statusCalls += 1;
      if (statusCalls === 1) return Promise.resolve(answer(repairReport()));
      return reloaded;
    }));
    renderAdmin();
    fireEvent.click(await screen.findByRole("button", { name: "Undo keep" }));
    await waitFor(() => expect(statusCalls).toBe(2));
    expect(screen.getByRole("button", { name: "Use this address" })).toHaveProperty("disabled", true);
    finishReload(answer(repairReport()));
    await waitFor(() => expect(screen.getByRole("button", { name: "Use this address" })).toHaveProperty("disabled", false));
  });

  it("runs a search, disables the actions while it runs and says what it found", async () => {
    let finish: (res: Response) => void = () => {};
    const searched = new Promise<Response>((resolve) => { finish = resolve; });
    const fetchMock = vi.fn((url: string) => {
      if (url === "/api/feed-repair") return searched;
      return Promise.resolve(answer(repairReport()));
    });
    vi.stubGlobal("fetch", fetchMock);
    renderAdmin();
    fireEvent.click(await screen.findByRole("button", { name: "Search for new addresses" }));
    expect(screen.getByRole("button", { name: "Searching\u2026 up to a minute" })).toHaveProperty("disabled", true);
    expect(screen.getByRole("button", { name: "Use this address" })).toHaveProperty("disabled", true);
    finish(answer({ total: 2, searched: 2, withOffer: 1, left: 0 }));
    expect((await screen.findByRole("status")).textContent).toBe("Searched 2 of 2 feeds. Found a working address for 1 feed.");
    expect(posts(fetchMock)).toEqual([{ action: "search" }]);
    expect(screen.getByRole("button", { name: "Search for new addresses" })).toHaveProperty("disabled", false);
  });
});

describe("StatusTab in AI scope", () => {
  it("says the source list has no AI feed, with no tagging line, when no AI feed is listed", async () => {
    const fetchMock = vi.fn(async (_url: string) => answer(report({ feeds: [] })));
    vi.stubGlobal("fetch", fetchMock);
    render(<StatusTab scope="ai" dark={false} searchQuery="" dataVersion={null} />);
    expect(await screen.findByText("No AI feeds: the source list has no feed with category AI.")).toBeTruthy();
    expect(screen.queryByText(/AI tagging/)).toBeNull();
    expect(screen.queryByText("No feeds match this filter.")).toBeNull();
    expect(fetchMock.mock.calls.map((c) => c[0])).toEqual(["/api/feed-status?scope=ai"]);
  });
});
