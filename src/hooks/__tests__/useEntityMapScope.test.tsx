// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { SnapshotProvider } from "@/components/SnapshotContext";
import { useEntityMap, useEntityArticles } from "../useEntityMap";
import { useEmerging } from "../useEmerging";
import type { Scope } from "@/lib/ai/scope";

const wrapper = ({ children }: { children: ReactNode }) => <SnapshotProvider>{children}</SnapshotProvider>;

// The answers do not matter here: only the URLs each hook asks for.
function stubFetch() {
  const fn = vi.fn(async () => ({ ok: false, status: 500, json: async () => ({}) }));
  vi.stubGlobal("fetch", fn);
  return fn;
}

function useAllMapCalls(scope: Scope) {
  useEntityMap(null, scope);
  useEmerging(7, scope);
  useEntityArticles("12", scope);
}

describe("Entity map requests", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("AI scope sends scope=ai on the graph, emerging and evidence calls", async () => {
    const fetchFn = stubFetch();
    renderHook(() => useAllMapCalls("ai"), { wrapper });
    await waitFor(() => expect(fetchFn).toHaveBeenCalledTimes(3));
    expect(fetchFn.mock.calls.map((c) => String((c as unknown[])[0])).sort()).toEqual([
      "/api/emerging?days=7&scope=ai",
      "/api/entities/12?scope=ai",
      "/api/graph?scope=ai",
    ]);
  });

  it("World sends the URLs as before", async () => {
    const fetchFn = stubFetch();
    renderHook(() => useAllMapCalls("world"), { wrapper });
    await waitFor(() => expect(fetchFn).toHaveBeenCalledTimes(3));
    expect(fetchFn.mock.calls.map((c) => String((c as unknown[])[0])).sort()).toEqual([
      "/api/emerging?days=7",
      "/api/entities/12",
      "/api/graph",
    ]);
  });
});
