// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useScope } from "../useScope";

describe("useScope", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("reads the stored AI choice for an admin", () => {
    localStorage.setItem("wd-scope", "ai");
    const { result } = renderHook(() => useScope(true, true));
    expect(result.current.scope).toBe("ai");
  });

  it("stays World for a non-admin even with AI stored", () => {
    localStorage.setItem("wd-scope", "ai");
    const { result } = renderHook(() => useScope(false, true));
    expect(result.current.scope).toBe("world");
  });

  it("is unknown with AI stored until the session answers, never World first", () => {
    localStorage.setItem("wd-scope", "ai");
    const seen: (string | null)[] = [];
    const { rerender } = renderHook(({ admin, known }) => {
      const { scope } = useScope(admin, known);
      seen.push(scope);
      return scope;
    }, { initialProps: { admin: false, known: false } });
    rerender({ admin: true, known: true });
    expect(seen.filter((s) => s !== null)).toEqual(["ai"]);
    expect(seen[0]).toBeNull();
  });

  it("persists a change in localStorage", () => {
    const { result } = renderHook(() => useScope(true, true));
    expect(result.current.scope).toBe("world");
    act(() => result.current.setScope("ai"));
    expect(result.current.scope).toBe("ai");
    expect(localStorage.getItem("wd-scope")).toBe("ai");
  });
});
