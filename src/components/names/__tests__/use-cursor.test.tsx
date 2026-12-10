// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import { useCursor } from "../NamesScreen";
import { INITIAL, type Visible } from "../name-screen-state";
import type { NameLists } from "../types";

const lists = (): NameLists => ({ review: [], mylist: [], snoozed: [], ignored: [] });
const visible = (source: object, keys = ["e1", "e2"]): Visible => ({
  searching: false, dup: false, items: [], groups: [], keys, names: keys.map((k) => k.toUpperCase()), source,
});

describe("useCursor", () => {
  it("sends the rows to the reducer at each reload, also when the keys stay the same", () => {
    const dispatch = vi.fn();
    const first = lists();
    const { rerender } = renderHook((v: Visible) => useCursor({ state: INITIAL, visible: v, dispatch }), { initialProps: visible(first) });
    expect(dispatch).toHaveBeenCalledTimes(1);
    rerender(visible(first));
    expect(dispatch).toHaveBeenCalledTimes(1);
    rerender(visible(lists()));
    expect(dispatch).toHaveBeenCalledTimes(2);
    expect(dispatch).toHaveBeenLastCalledWith({ type: "keep", keys: ["e1", "e2"], names: ["E1", "E2"] });
    rerender(visible(first, ["e2", "e1"]));
    expect(dispatch).toHaveBeenLastCalledWith({ type: "keep", keys: ["e2", "e1"], names: ["E2", "E1"] });
  });
});
