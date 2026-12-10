// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useNameActions, BUSY_MESSAGE, UNDO_GONE_MESSAGE } from "../useNames";
import { RequestError, type Step } from "@/components/names/name-requests";
import type { Focus } from "@/components/names/types";

const A: Focus = { key: "ea", name: "A" };
const B: Focus = { key: "eb", name: "B" };

let log: string[] = [];

function undoOf(name: string, fail = false, status = 0): Step {
  return async () => {
    if (status > 0) throw new RequestError(`undo ${name} answered ${status}`, status);
    if (fail) throw new Error(`undo ${name} failed`);
    log.push(`undo ${name}`);
    return [];
  };
}

function step(name: string, opts: { fail?: boolean; gate?: Promise<void>; undoFails?: boolean; undoStatus?: number } = {}): Step {
  return async () => {
    if (opts.gate !== undefined) await opts.gate;
    if (opts.fail) throw new Error(`${name} failed`);
    log.push(name);
    return [undoOf(name, opts.undoFails, opts.undoStatus)];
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
    let done = false;
    await act(async () => { done = await result.current.run([step("a")], "Done.", A); });
    expect(done).toBe(true);
    expect(result.current.toast).toBe("Done.");
    expect(result.current.canUndo).toBe(true);
    expect(onChanged).toHaveBeenCalledTimes(1);
    let cursor: Focus | null = null;
    await act(async () => { cursor = await result.current.undo(); });
    expect(log).toEqual(["a", "undo a"]);
    expect(cursor).toEqual(A);
    expect(result.current.canUndo).toBe(false);
  });

  it("on a failure shows the error, reloads, and keeps the Undo of the finished steps", async () => {
    const onChanged = vi.fn();
    const { result } = renderHook(() => useNameActions(onChanged));
    let done = true;
    await act(async () => { done = await result.current.run([step("a"), step("b", { fail: true }), step("c")], "Done.", A); });
    expect(done).toBe(false);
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
    let first: Promise<boolean> = Promise.resolve(true);
    act(() => { first = result.current.run([step("a", { gate: slow.promise })], "A.", A); });
    let done = true;
    await act(async () => { done = await result.current.run([step("b")], "B.", B); });
    expect(done).toBe(false);
    expect(result.current.errors).toEqual([BUSY_MESSAGE]);
    slow.open();
    await act(() => first);
    expect(log).toEqual(["a"]);
  });

  it("keeps an Undo pressed while another request runs", async () => {
    const { result } = renderHook(() => useNameActions(vi.fn()));
    await act(() => result.current.run([step("a")], "A.", A));
    const slow = gate();
    let second: Promise<boolean> = Promise.resolve(true);
    act(() => { second = result.current.run([step("b", { gate: slow.promise })], "B.", B); });
    let cursor: Focus | null | "unset" = "unset";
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
    await act(() => result.current.run([step("a", { undoFails: true })], "A.", A));
    let cursor: Focus | null | "unset" = "unset";
    await act(async () => { cursor = await result.current.undo(); });
    expect(result.current.errors).toEqual(["undo a failed"]);
    expect(result.current.canUndo).toBe(true);
    expect(cursor).toBeNull();
  });

  it("drops an Undo that the server refuses for good, and says so", async () => {
    const { result } = renderHook(() => useNameActions(vi.fn()));
    await act(() => result.current.run([step("a", { undoStatus: 409 })], "A.", A));
    await act(async () => { await result.current.undo(); });
    expect(result.current.errors).toEqual(["undo a answered 409", UNDO_GONE_MESSAGE]);
    expect(result.current.canUndo).toBe(false);
  });
});
