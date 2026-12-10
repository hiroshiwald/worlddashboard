import { describe, it, expect } from "vitest";
import { emptyText, INITIAL, screenReducer, visibleOf, type ScreenState } from "../name-screen-state";
import { ignoredItem, type Item } from "../name-items";
import type { NameLists } from "../types";

const item = (id: number): Item => ignoredItem({ id, name: `N${id}`, alsoCalled: [] });
const LISTS: NameLists = { review: [], mylist: [], snoozed: [], ignored: [{ id: 2, name: "B", alsoCalled: [] }, { id: 1, name: "A", alsoCalled: [] }] };

describe("screenReducer", () => {
  it("clears the search, the cursor, the selection and the panel on a new view", () => {
    let s: ScreenState = { ...INITIAL, search: "x", cursor: "e1", panel: item(1) };
    s = screenReducer(s, { type: "select", item: item(1), on: true });
    s = screenReducer(s, { type: "view", view: "mylist" });
    expect(s).toMatchObject({ view: "mylist", search: "", cursor: null, panel: null });
    expect(s.selected.size).toBe(0);
  });

  it("keeps the selection of names while the search changes, not of groups", () => {
    let s = screenReducer(INITIAL, { type: "select", item: item(1), on: true });
    s = screenReducer(s, { type: "search", text: "n" });
    expect([...s.selected.keys()]).toEqual(["e1"]);
    s = screenReducer({ ...s, view: "duplicates" }, { type: "selectGroup", key: "g1", on: true });
    s = screenReducer(s, { type: "search", text: "nn" });
    expect(s.groups.size).toBe(0);
  });

  it("reverses the active sort column and starts another largest first", () => {
    let s = screenReducer(INITIAL, { type: "sort", key: "m7" });
    expect(s.sort).toEqual({ key: "m7", desc: false });
    s = screenReducer(s, { type: "sort", key: "outlets" });
    expect(s.sort).toEqual({ key: "outlets", desc: true });
  });

  it("moves the cursor inside the rows", () => {
    const keys = ["a", "b", "c"];
    let s = screenReducer(INITIAL, { type: "move", keys, step: 1 });
    expect(s.cursor).toBe("a");
    s = screenReducer(s, { type: "move", keys, step: -1 });
    expect(s.cursor).toBe("a");
    s = screenReducer(screenReducer(s, { type: "move", keys, step: 1 }), { type: "move", keys, step: 1 });
    s = screenReducer(s, { type: "move", keys, step: 1 });
    expect(s.cursor).toBe("c");
  });

  it("gives the cursor to the row that takes the place of a row that left", () => {
    let s = screenReducer({ ...INITIAL, cursor: "b" }, { type: "keep", keys: ["a", "b", "c"] });
    expect(s.cursorIndex).toBe(1);
    s = screenReducer(s, { type: "keep", keys: ["a", "c"] });
    expect(s.cursor).toBe("c");
    s = screenReducer(s, { type: "keep", keys: [] });
    expect(s.cursor).toBeNull();
    const same = { ...INITIAL, cursor: "a" };
    expect(screenReducer(same, { type: "keep", keys: ["a"] })).toBe(same);
  });

  it("puts the cursor on the name of an opened panel", () => {
    expect(screenReducer(INITIAL, { type: "panel", item: item(3) }).cursor).toBe("e3");
  });
});

describe("visibleOf", () => {
  it("shows the list, the search matches or the duplicate groups", () => {
    expect(visibleOf({ ...INITIAL, view: "ignored" }, LISTS, null, []).keys).toEqual(["e1", "e2"]);
    const searching = visibleOf({ ...INITIAL, view: "duplicates", search: "a" }, LISTS, [], []);
    expect(searching).toMatchObject({ searching: true, dup: false, items: [] });
    expect(visibleOf({ ...INITIAL, view: "tracked" }, LISTS, null, []).keys).toEqual([]);
  });
});

describe("emptyText", () => {
  it("names the search, else the view", () => {
    expect(emptyText("review", "Kes ")).toBe("No name matches “Kes ”.");
    expect(emptyText("snoozed", "")).toBe("No snoozed names.");
    expect(emptyText("duplicates", "")).toMatch(/^No duplicates to check\./);
  });
});
