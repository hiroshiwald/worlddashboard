// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useNameActions, BUSY_MESSAGE } from "../useNames";
import type { Step } from "@/components/names/name-requests";

let log: string[] = [];

function undoOf(name: string, fail = false): Step {
  return async () => {
    if (fail) throw new Error(`undo ${name} failed`);
    log.push(`undo ${name}`);
    return [];
  };
}

function step(name: string, opts: { fail?: boolean; gate?: Promise<void>; undoFails?: boolean } = {}): Step {
  return async () => {
    if (opts.gate !== undefined) await opts.gate;
    if (opts.fail) throw new Error(`${name} failed`);
    log.push(name);
    return [undoOf(name, opts.undoFails)];
  };
}

function gate() {
  let open = () => {};
  const promise = new Promise<void>((resolve) => { open = resolve; });
  return { promise, open };
}

beforeEach(() => {
  log = [];
});

describe("useNameActions", () => {
  it("runs an action, shows its toast, reloads, and undoes it", async () => {
    const onChanged = vi.fn();
    const { result } = renderHook(() => useNameActions(onChanged));
    await act(() => result.current.run([step("a")], "Done.", "ea"));
    expect(result.current.toast).toBe("Done.");
    expect(result.current.canUndo).toBe(true);
    expect(onChanged).toHaveBeenCalledTimes(1);
    let cursor: string | null = null;
    await act(async () => { cursor = await result.current.undo(); });
    expect(log).toEqual(["a", "undo a"]);
    expect(cursor).toBe("ea");
    expect(result.current.canUndo).toBe(false);
  });

  it("on a failure shows the error, reloads, and keeps the Undo of the finished steps", async () => {
    const onChanged = vi.fn();
    const { result } = renderHook(() => useNameActions(onChanged));
    await act(() => result.current.run([step("a"), step("b", { fail: true }), step("c")], "Done.", "ea"));
    expect(result.current.errors).toEqual(["b failed"]);
    expect(result.current.toast).toBeNull();
    expect(onChanged).toHaveBeenCalledTimes(1);
    expect(result.current.canUndo).toBe(true);
    await act(() => result.current.undo());
    expect(log).toEqual(["a", "undo a"]);
  });

  it("refuses an action while another runs, and says so", async () => {
    const { result } = renderHook(() => useNameActions(vi.fn()));
    const slow = gate();
    let first: Promise<void> = Promise.resolve();
    act(() => { first = result.current.run([step("a", { gate: slow.promise })], "A.", "ea"); });
    await act(() => result.current.run([step("b")], "B.", "eb"));
    expect(result.current.errors).toEqual([BUSY_MESSAGE]);
    slow.open();
    await act(() => first);
    expect(log).toEqual(["a"]);
  });

  it("keeps an Undo pressed while another request runs", async () => {
    const { result } = renderHook(() => useNameActions(vi.fn()));
    await act(() => result.current.run([step("a")], "A.", "ea"));
    const slow = gate();
    let second: Promise<void> = Promise.resolve();
    act(() => { second = result.current.run([step("b", { gate: slow.promise })], "B.", "eb"); });
    let cursor: string | null = "unset";
    await act(async () => { cursor = await result.current.undo(); });
    expect(result.current.errors).toEqual([BUSY_MESSAGE]);
    expect(cursor).toBeNull();
    slow.open();
    await act(() => second);
    await act(() => result.current.undo());
    await act(() => result.current.undo());
    expect(log).toEqual(["a", "b", "undo b", "undo a"]);
  });

  it("puts a failed Undo back, so Z can try it again", async () => {
    const { result } = renderHook(() => useNameActions(vi.fn()));
    await act(() => result.current.run([step("a", { undoFails: true })], "A.", "ea"));
    let cursor: string | null = "unset";
    await act(async () => { cursor = await result.current.undo(); });
    expect(result.current.errors).toEqual(["undo a failed"]);
    expect(result.current.canUndo).toBe(true);
    expect(cursor).toBeNull();
  });
});
