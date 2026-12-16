// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, renderHook, waitFor, act } from "@testing-library/react";
import type { ReactNode } from "react";
import { useNewsfeed, normalizeQuery } from "../useNewsfeed";
import { SnapshotProvider } from "@/components/SnapshotContext";

const wrapper = ({ children }: { children: ReactNode }) => <SnapshotProvider>{children}</SnapshotProvider>;

const candidate = { nameNorm: "cyan", name: "Cyan", typeHint: "company", firstSeenAt: "2026-11-16T08:00:00.000Z", mentionCount: 3 };
const item = (id: string, over: object = {}) => ({
  id, title: `T${id}`, link: "https://x.test", sourceName: "S", sourceCategory: "news",
  firstSeenAt: "2026-11-16T11:00:00.000Z", publishedAt: null, namesPending: false, entities: [], candidates: [candidate], ...over,
});

function stubFetch(handler: (url: string, init?: RequestInit) => { status?: number; body: unknown }) {
  const fn = vi.fn((url: string, init?: RequestInit) => {
    const { status = 200, body } = handler(url, init);
    return Promise.resolve({ ok: status < 400, status, json: async () => body });
  });
  vi.stubGlobal("fetch", fn);
  return fn;
}

describe("useNewsfeed", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("loads the feed and growth", async () => {
    stubFetch((url) =>
      url.startsWith("/api/feed")
        ? { body: { items: [item("1")], nextCursor: "c", lastIngestAt: "2026-11-16T11:30:00.000Z" } }
        : { body: { entities: [{ id: 5, growth: { state: "Rising", ratioText: "4.0" }, nearestTracked: [] }] } },
    );
    const { result } = renderHook(() => useNewsfeed(), { wrapper });
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.items).toHaveLength(1);
    expect(result.current.hasMore).toBe(true);
    await waitFor(() => expect(result.current.growth["5"]?.state).toBe("Rising"));
  });

  it("treats 503 as dbUnconfigured", async () => {
    stubFetch(() => ({ status: 503, body: { error: "x" } }));
    const { result } = renderHook(() => useNewsfeed(), { wrapper });
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.dbUnconfigured).toBe(true);
    expect(result.current.error).toBeNull();
  });

  it("reports a failed load", async () => {
    stubFetch(() => ({ status: 500, body: {} }));
    const { result } = renderHook(() => useNewsfeed(), { wrapper });
    await waitFor(() => expect(result.current.error).not.toBeNull());
  });

  it("tracks a candidate through POST /api/candidates and moves it to entities", async () => {
    const fetchFn = stubFetch((url, init) => {
      if (init?.method === "POST") return { body: { ok: true } };
      if (url.startsWith("/api/feed")) return { body: { items: [item("1")], nextCursor: null, lastIngestAt: null } };
      return { body: { entities: [] } };
    });
    const { result } = renderHook(() => useNewsfeed(), { wrapper });
    await waitFor(() => expect(result.current.items).toHaveLength(1));
    await act(async () => {
      await result.current.trackCandidate(candidate);
    });
    const post = fetchFn.mock.calls.find(([, init]) => init?.method === "POST");
    expect(JSON.parse(String(post?.[1]?.body))).toEqual({ nameNorm: "cyan", attention: "watch" });
    expect(result.current.items[0].entities[0]).toMatchObject({ name: "Cyan", status: "tracked" });
    expect(result.current.items[0].candidates).toHaveLength(0);
  });

  it("surfaces an action failure and leaves the item untouched", async () => {
    stubFetch((url, init) => {
      if (init?.method === "POST") return { status: 409, body: { error: "conflict" } };
      if (url.startsWith("/api/feed")) return { body: { items: [item("1")], nextCursor: null, lastIngestAt: null } };
      return { body: { entities: [] } };
    });
    const { result } = renderHook(() => useNewsfeed(), { wrapper });
    await waitFor(() => expect(result.current.items).toHaveLength(1));
    await act(async () => {
      await result.current.trackCandidate(candidate);
    });
    expect(result.current.actionError).toBe("conflict");
    expect(result.current.items[0].candidates).toHaveLength(1);
  });

  it("holds polled articles until showPending", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const fetchFn = stubFetch((url) => {
      if (url.includes("after=")) return { body: { items: [item("2")], nextCursor: null, lastIngestAt: null } };
      if (url.startsWith("/api/feed")) return { body: { items: [item("1")], nextCursor: null, lastIngestAt: null } };
      return { body: { entities: [] } };
    });
    const { result } = renderHook(() => useNewsfeed(), { wrapper });
    await waitFor(() => expect(result.current.items).toHaveLength(1));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    await waitFor(() => expect(result.current.pendingCount).toBe(1));
    expect(fetchFn.mock.calls.some(([u]) => String(u).includes("after="))).toBe(true);
    expect(result.current.items).toHaveLength(1);
    act(() => result.current.showPending());
    expect(result.current.items.map((a) => a.id)).toEqual(["2", "1"]);
    expect(result.current.pendingCount).toBe(0);
  });

  const L0 = "2026-11-16T11:00:00.000Z";
  const L1 = "2026-11-16T12:00:00.000Z";
  const tick = () => act(async () => {
    await vi.advanceTimersByTimeAsync(60_000);
  });
  const plainPage = (u: unknown) => String(u) === "/api/feed?limit=100";

  it("refreshes rows on screen once after mount, then only after a run adds articles", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let polls = 0;
    let pageCalls = 0;
    const fetchFn = stubFetch((url) => {
      if (url.includes("after=")) {
        polls += 1;
        const items = polls === 2 ? [item("2", { candidates: [] })] : [];
        return { body: { items, nextCursor: null, lastIngestAt: polls >= 2 ? L1 : L0 } };
      }
      if (url.startsWith("/api/feed")) {
        pageCalls += 1;
        const named = pageCalls >= 3;
        const rows = named ? [item("2"), item("1")] : [item("1", { candidates: [] })];
        return { body: { items: rows, nextCursor: null, lastIngestAt: L0 } };
      }
      return { body: { entities: [] } };
    });
    const { result } = renderHook(() => useNewsfeed(), { wrapper });
    await waitFor(() => expect(result.current.items).toHaveLength(1));
    await tick();
    expect(fetchFn.mock.calls.filter(([u]) => plainPage(u))).toHaveLength(1);
    await tick();
    await waitFor(() => expect(result.current.pendingCount).toBe(1));
    expect(result.current.items[0].candidates).toHaveLength(0);
    await tick();
    await waitFor(() => expect(result.current.items[0].candidates).toHaveLength(1));
    act(() => result.current.showPending());
    expect(result.current.items.map((a) => [a.id, a.candidates.length])).toEqual([["2", 1], ["1", 1]]);
    await tick();
    expect(fetchFn.mock.calls.filter(([u]) => plainPage(u))).toHaveLength(2);
  });

  it("keeps polling for new rows while the row refresh fails", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const fetchFn = stubFetch((url) => {
      if (url.includes("after=")) return { body: { items: [item("2")], nextCursor: null, lastIngestAt: L0 } };
      if (plainPage(url)) return { status: 500, body: {} };
      if (url.startsWith("/api/feed")) return { body: { items: [item("1")], nextCursor: null, lastIngestAt: L0 } };
      return { body: { entities: [] } };
    });
    const { result } = renderHook(() => useNewsfeed(), { wrapper });
    await waitFor(() => expect(result.current.items).toHaveLength(1));
    await tick();
    await tick();
    await waitFor(() => expect(result.current.pendingCount).toBe(1));
    expect(fetchFn.mock.calls.filter(([u]) => String(u).includes("after="))).toHaveLength(2);
    expect(fetchFn.mock.calls.filter(([u]) => plainPage(u))).toHaveLength(2);
    expect(result.current.pollError).toBe(false);
    warn.mockRestore();
  });

  it("drops a refreshed copy fetched before a Track finished, then fetches again", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let release: () => void = () => undefined;
    let refreshes = 0;
    const reply = (body: unknown) => ({ ok: true, status: 200, json: async () => body });
    const fetchFn = vi.fn((url: string) => {
      if (plainPage(url)) {
        refreshes += 1;
        const body = { items: [item("1")], nextCursor: null, lastIngestAt: L0 };
        if (refreshes > 1) return Promise.resolve(reply({ ...body, items: [item("1", { candidates: [], entities: [{ id: "7", name: "Cyan", type: "company", status: "tracked", role: "satellite", firstSeenAt: L0 }] })] }));
        return new Promise((resolve) => {
          release = () => resolve(reply(body));
        });
      }
      if (url.includes("after=")) return Promise.resolve(reply({ items: [], nextCursor: null, lastIngestAt: L0 }));
      if (url.startsWith("/api/feed")) return Promise.resolve(reply({ items: [item("1")], nextCursor: null, lastIngestAt: L0 }));
      if (url.startsWith("/api/candidates")) return Promise.resolve(reply({ id: 7 }));
      return Promise.resolve(reply({ entities: [] }));
    });
    vi.stubGlobal("fetch", fetchFn);
    const { result } = renderHook(() => useNewsfeed(), { wrapper });
    await waitFor(() => expect(result.current.items).toHaveLength(1));
    await tick();
    await act(async () => {
      await result.current.trackCandidate(candidate);
    });
    expect(result.current.items[0].candidates).toHaveLength(0);
    await act(async () => {
      release();
    });
    expect(result.current.items[0].candidates).toHaveLength(0);
    expect(result.current.items[0].entities.map((e) => e.status)).toEqual(["tracked"]);
    await tick();
    await waitFor(() => expect(refreshes).toBe(2));
    expect(result.current.items[0].entities.map((e) => e.name)).toEqual(["Cyan"]);
  });

  it("AI scope sends scope=ai on the page, the growth call, the poll and the next page", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const fetchFn = stubFetch((url) => {
      if (url.includes("after=")) return { body: { items: [item("3")], nextCursor: null, lastIngestAt: null } };
      if (url.includes("before=")) return { body: { items: [item("2")], nextCursor: null, lastIngestAt: null } };
      if (url.startsWith("/api/feed")) return { body: { items: [item("1")], nextCursor: "c", lastIngestAt: null } };
      return { body: { entities: [] } };
    });
    const { result } = renderHook(() => useNewsfeed("", "ai"), { wrapper });
    await waitFor(() => expect(result.current.items).toHaveLength(1));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    await waitFor(() => expect(result.current.pendingCount).toBe(1));
    await act(async () => {
      await result.current.loadMore();
    });
    const urls = fetchFn.mock.calls.map(([u]) => String(u));
    expect(urls.some((u) => u.startsWith("/api/entities?sort=growth"))).toBe(true);
    expect(urls.some((u) => u.includes("after="))).toBe(true);
    expect(urls.some((u) => u.includes("before="))).toBe(true);
    expect(urls.every((u) => u.endsWith("&scope=ai"))).toBe(true);
  });

  it("World sends no scope param", async () => {
    const fetchFn = stubFetch((url) =>
      url.startsWith("/api/feed") ? { body: { items: [item("1")], nextCursor: null, lastIngestAt: null } } : { body: { entities: [] } },
    );
    const { result } = renderHook(() => useNewsfeed("", "world"), { wrapper });
    await waitFor(() => expect(result.current.items).toHaveLength(1));
    expect(fetchFn.mock.calls.every(([u]) => !String(u).includes("scope="))).toBe(true);
  });

  it("normalizes search text to the server's 2..100 range", () => {
    expect(normalizeQuery("  ab ")).toBe("ab");
    expect(normalizeQuery(" a ")).toBeNull();
    expect(normalizeQuery("x".repeat(101))).toBeNull();
  });

  it("debounces, searches the server with q, and pages with q", async () => {
    const fetchFn = stubFetch((url) => {
      if (!url.startsWith("/api/feed")) return { body: { entities: [] } };
      const hit = url.includes("before=") ? "2" : "1";
      return { body: { items: [item(hit)], nextCursor: hit === "1" ? "c" : null, lastIngestAt: null } };
    });
    const feedCalls = () => fetchFn.mock.calls.map((c) => String(c[0])).filter((u) => u.startsWith("/api/feed"));
    const { result, rerender } = renderHook(({ q }) => useNewsfeed(q), { initialProps: { q: "" }, wrapper });
    await waitFor(() => expect(result.current.loading).toBe(false));
    rerender({ q: "iran" });
    expect(result.current.searching).toBe(true);
    expect(feedCalls().some((u) => u.includes("q=iran"))).toBe(false);
    await waitFor(() => expect(feedCalls().some((u) => u.includes("q=iran"))).toBe(true));
    await waitFor(() => expect(result.current.searching).toBe(false));
    await act(async () => { await result.current.loadMore(); });
    expect(feedCalls().some((u) => u.includes("before=c") && u.includes("q=iran"))).toBe(true);
    expect(result.current.items).toHaveLength(2);
  });

  it("shows no search state for a one-character query and does not send q", async () => {
    const fetchFn = stubFetch(() => ({ body: { items: [], nextCursor: null, lastIngestAt: null, entities: [] } }));
    const { result } = renderHook(() => useNewsfeed("a"), { wrapper });
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.searchActive).toBe(false);
    expect(fetchFn.mock.calls.every((c) => !String(c[0]).includes("q="))).toBe(true);
  });

  describe("saved copy", () => {
    const feedBody = (id: string) => ({ items: [item(id)], nextCursor: null, lastIngestAt: null });
    type Feed = ReturnType<typeof useNewsfeed>;

    // The provider stays mounted while the probe (the Newsfeed tab) is unmounted and mounted again.
    function Probe({ q, out }: { q: string; out: { current: Feed | null } }) {
      out.current = useNewsfeed(q);
      return null;
    }
    const App = ({ show, q, out }: { show: boolean; q: string; out: { current: Feed | null } }) => (
      <SnapshotProvider>{show && <Probe q={q} out={out} />}</SnapshotProvider>
    );

    // First visit loads item "1" and saves it; the second visit gets `second` from the server.
    async function leaveAndReturn(second: (url: string, init?: RequestInit) => { status?: number; body: unknown }, q = "", between?: (feed: Feed) => Promise<void>) {
      let phase = 1;
      const fetchFn = stubFetch((url, init) =>
        phase === 1 ? { body: url.startsWith("/api/feed") ? feedBody("1") : { entities: [] } } : second(url, init),
      );
      const out: { current: Feed | null } = { current: null };
      const view = render(<App show q="" out={out} />);
      await waitFor(() => expect(out.current?.items).toHaveLength(1));
      if (between) await between(out.current as Feed);
      view.rerender(<App show={false} q="" out={out} />);
      phase = 2;
      fetchFn.mockClear();
      view.rerender(<App show q={q} out={out} />);
      return { out, fetchFn };
    }
    const feedOrEmpty = (id: string) => (url: string) => ({ body: url.startsWith("/api/feed") ? feedBody(id) : { entities: [] } });
    const feedCalls = (fn: ReturnType<typeof stubFetch>) => fn.mock.calls.filter(([u]) => String(u).startsWith("/api/feed"));

    it("shows the copy at once and still fetches", async () => {
      const { out, fetchFn } = await leaveAndReturn(feedOrEmpty("2"));
      expect(out.current?.loading).toBe(false);
      expect(out.current?.items.map((a) => a.id)).toEqual(["1"]);
      await waitFor(() => expect(feedCalls(fetchFn)).toHaveLength(1));
    });

    it("replaces the copy with the server data", async () => {
      const { out } = await leaveAndReturn(feedOrEmpty("2"));
      await waitFor(() => expect(out.current?.items.map((a) => a.id)).toEqual(["2"]));
      expect(out.current?.loading).toBe(false);
    });

    it("keeps the copy and sets no error when the background fetch fails", async () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
      const { out, fetchFn } = await leaveAndReturn(() => ({ status: 500, body: {} }));
      await waitFor(() => expect(feedCalls(fetchFn)).toHaveLength(1));
      await waitFor(() => expect(warn).toHaveBeenCalled());
      expect(out.current?.items.map((a) => a.id)).toEqual(["1"]);
      expect(out.current?.error).toBeNull();
      expect(out.current?.loading).toBe(false);
      warn.mockRestore();
    });

    it("does not use the copy while a search is active", async () => {
      const { out } = await leaveAndReturn(feedOrEmpty("2"), "iran");
      expect(out.current?.loading).toBe(true);
      expect(out.current?.items).toEqual([]);
    });

    it("saves the reader's own Track change so a remount shows it", async () => {
      const { out } = await leaveAndReturn(
        (url, init) => (init?.method === "POST" ? { body: { ok: true } } : feedOrEmpty("1")(url)),
        "",
        async (feed) => {
          await act(async () => {
            await feed.trackCandidate(candidate);
          });
        },
      );
      expect(out.current?.items[0].entities[0]).toMatchObject({ name: "Cyan", status: "tracked" });
    });
  });
});
