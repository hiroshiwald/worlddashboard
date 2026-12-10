import { describe, it, expect } from "vitest";
import { emptyText, INITIAL, screenReducer, visibleOf, type ScreenAction, type ScreenState } from "../name-screen-state";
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
    s = screenReducer(s, { type: "keep", keys: ["a", "c"] });
    expect(s.cursor).toBe("c");
    s = screenReducer(s, { type: "keep", keys: [] });
    expect(s.cursor).toBeNull();
  });

  it("finds the place of a row the cursor reached with J, a click or the panel", () => {
    const keys = ["a", "b", "c", "d", "e"];
    let s = screenReducer(INITIAL, { type: "keep", keys });
    for (let i = 0; i < 4; i++) s = screenReducer(s, { type: "move", keys, step: 1 });
    expect(s.cursor).toBe("d");
    expect(screenReducer(s, { type: "keep", keys: ["a", "b", "c", "e"] }).cursor).toBe("e");
    s = screenReducer(s, { type: "cursor", key: "b" });
    expect(screenReducer(s, { type: "keep", keys: ["a", "c", "d", "e"] }).cursor).toBe("c");
    s = screenReducer(s, { type: "panel", item: { ...item(3), key: "c" } });
    expect(screenReducer(s, { type: "keep", keys: ["a", "b", "d", "e"] }).cursor).toBe("d");
  });

  it("after an Undo, puts the cursor on the restored row when it shows again, else leaves it", () => {
    let s = screenReducer({ ...INITIAL, cursor: "c" }, { type: "keep", keys: ["a", "c"] });
    s = screenReducer(s, { type: "undone", key: "b" });
    expect(s.cursor).toBe("c");
    const back = screenReducer(s, { type: "keep", keys: ["a", "b", "c"] });
    expect(back.cursor).toBe("b");
    expect(screenReducer(back, { type: "keep", keys: ["a", "c"] }).cursor).toBe("c");
    const elsewhere = screenReducer(s, { type: "keep", keys: ["a", "c", "d"] });
    expect(elsewhere.cursor).toBe("c");
    expect(screenReducer(elsewhere, { type: "keep", keys: ["a", "b", "c", "d"] }).cursor).toBe("c");
    expect(screenReducer(s, { type: "view", view: "mylist" }).undone).toBeNull();
  });

  it("after an Undo whose row already shows, puts the cursor there at once and keeps nothing for later", () => {
    let s = screenReducer({ ...INITIAL, cursor: "c" }, { type: "keep", keys: ["a", "b", "c"] });
    s = screenReducer(s, { type: "undone", key: "a" });
    expect(s).toMatchObject({ cursor: "a", undone: null });
  });

  it("forgets a waiting Undo row once the owner moves the cursor or sorts", () => {
    const keys = ["a", "c"];
    const waiting = screenReducer(screenReducer({ ...INITIAL, cursor: "c" }, { type: "keep", keys }), { type: "undone", key: "b" });
    const moves: ScreenAction[] = [
      { type: "move", keys, step: -1 }, { type: "cursor", key: "a" }, { type: "panel", item: { ...item(3), key: "a" } }, { type: "sort", key: "m30" },
    ];
    for (const move of moves) {
      const s = screenReducer(waiting, move);
      expect(s.undone).toBeNull();
      expect(screenReducer(s, { type: "keep", keys: ["a", "b", "c"] }).cursor).not.toBe("b");
    }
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
