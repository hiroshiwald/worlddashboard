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
    const { result } = renderHook(() => useScope(true));
    expect(result.current.scope).toBe("ai");
  });

  it("stays World for a non-admin even with AI stored", () => {
    localStorage.setItem("wd-scope", "ai");
    const { result } = renderHook(() => useScope(false));
    expect(result.current.scope).toBe("world");
  });

  it("persists a change in localStorage", () => {
    const { result } = renderHook(() => useScope(true));
    expect(result.current.scope).toBe("world");
    act(() => result.current.setScope("ai"));
    expect(result.current.scope).toBe("ai");
    expect(localStorage.getItem("wd-scope")).toBe("ai");
  });
});
