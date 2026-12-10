import { describe, it, expect } from "vitest";
import { emptyText, INITIAL, screenReducer, visibleOf, type ScreenAction, type ScreenState } from "../name-screen-state";
import { ignoredItem, type Item } from "../name-items";
import type { Focus, NameLists, SearchMatch } from "../types";

const item = (id: number): Item => ignoredItem({ id, name: `N${id}`, alsoCalled: [] });
const keep = (keys: string[]): ScreenAction => ({ type: "keep", keys, names: keys.map((k) => k.toUpperCase()) });
const focus = (key: string): Focus => ({ key, name: key.toUpperCase() });
// An action or an Undo that runs, then finishes with `target` as the row it wants.
const settle = (s: ScreenState, target: Focus) =>
  screenReducer(screenReducer(s, { type: "pending" }), { type: "settled", focus: target });
const undo = (s: ScreenState, key: string) => settle(s, focus(key));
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
    let s = screenReducer({ ...INITIAL, cursor: "b" }, keep(["a", "b", "c"]));
    s = screenReducer(s, keep(["a", "c"]));
    expect(s.cursor).toBe("c");
    s = screenReducer(s, keep([]));
    expect(s.cursor).toBeNull();
  });

  it("finds the place of a row the cursor reached with J, a click or the panel", () => {
    const keys = ["a", "b", "c", "d", "e"];
    let s = screenReducer(INITIAL, keep(keys));
    for (let i = 0; i < 4; i++) s = screenReducer(s, { type: "move", keys, step: 1 });
    expect(s.cursor).toBe("d");
    expect(screenReducer(s, keep(["a", "b", "c", "e"])).cursor).toBe("e");
    s = screenReducer(s, { type: "cursor", key: "b" });
    expect(screenReducer(s, keep(["a", "c", "d", "e"])).cursor).toBe("c");
    s = screenReducer(s, { type: "panel", item: { ...item(3), key: "c" } });
    expect(screenReducer(s, keep(["a", "b", "d", "e"])).cursor).toBe("d");
  });

  it("after an Undo, puts the cursor on the restored row when the reload shows it, else leaves it", () => {
    const s = undo(screenReducer({ ...INITIAL, cursor: "c" }, keep(["a", "c"])), "b");
    expect(s.cursor).toBe("c");
    const back = screenReducer(s, keep(["a", "b", "c"]));
    expect(back).toMatchObject({ cursor: "b", want: null });
    expect(screenReducer(s, keep(["a", "c", "d"]))).toMatchObject({ cursor: "c", want: null });
  });

  it("does not give the cursor to a row that shows before the Undo and is gone after it", () => {
    const s = undo(screenReducer({ ...INITIAL, cursor: "eA" }, keep(["eA", "eX", "eC"])), "eX");
    expect(screenReducer(s, keep(["eA", "eC"])).cursor).toBe("eA");
  });

  it("gives the cursor to the restored row on a reload with the same rows", () => {
    const s = undo(screenReducer({ ...INITIAL, cursor: "c" }, keep(["a", "b", "c"])), "a");
    expect(screenReducer(s, keep(["a", "b", "c"])).cursor).toBe("a");
  });

  it("keeps the owner's cursor move, panel, sort, view or search made while the Undo ran, or after", () => {
    const keys = ["a", "c"];
    const running = screenReducer(screenReducer({ ...INITIAL, cursor: "c" }, keep(keys)), { type: "pending" });
    const moves: ScreenAction[] = [
      { type: "move", keys, step: -1 }, { type: "cursor", key: "a" }, { type: "panel", item: { ...item(3), key: "a" } },
      { type: "sort", key: "m30" }, { type: "view", view: "mylist" }, { type: "search", text: "x" },
    ];
    for (const move of moves) {
      const during = screenReducer(screenReducer(running, move), { type: "settled", focus: focus("b") });
      expect(during.want).toBeNull();
      const after = screenReducer(screenReducer(running, { type: "settled", focus: focus("b") }), move);
      expect(after.want).toBeNull();
    }
  });

  it("forgets the Undo when it did not run, and ignores an Undo that this screen did not start", () => {
    const running = screenReducer(INITIAL, { type: "pending" });
    expect(screenReducer(running, { type: "settled", focus: null }).want).toBeNull();
    expect(screenReducer(INITIAL, { type: "settled", focus: focus("b") }).want).toBeNull();
    expect(screenReducer(running, keep(["a"])).want).toBe("pending");
  });

  it("gives the cursor to a Combine's main after the reload, also a candidate main that is now an entity", () => {
    const before = screenReducer({ ...INITIAL, cursor: "e5" }, keep(["e1", "e2", "e5", "e3"]));
    const entityMain = settle(before, focus("e9"));
    expect(screenReducer(entityMain, keep(["e1", "e9", "e2", "e3"])).cursor).toBe("e9");
    const candidateMain = settle(before, { key: "creko diq", name: "Reko Diq" });
    const reloaded = screenReducer(candidateMain, { type: "keep", keys: ["e1", "e77", "e3"], names: ["A", "Reko Diq", "C"] });
    expect(reloaded.cursor).toBe("e77");
    expect(screenReducer(entityMain, keep(["e1", "e2", "e3"])).cursor).toBe("e3");
  });

  it("keeps a Combine's target for its own reload when an older reload lands while it runs", () => {
    const before = screenReducer({ ...INITIAL, cursor: "e5" }, { type: "keep", keys: ["e1", "creko diq", "e5", "e3"], names: ["A", "Reko Diq", "E", "C"] });
    const running = screenReducer(before, { type: "pending" });
    const older = screenReducer(running, { type: "keep", keys: ["e1", "creko diq", "e5", "e3"], names: ["A", "Reko Diq", "E", "C"] });
    expect(older).toMatchObject({ cursor: "e5", want: "pending" });
    const done = screenReducer(older, { type: "settled", focus: { key: "creko diq", name: "Reko Diq" } });
    const reloaded = screenReducer(done, { type: "keep", keys: ["e1", "e77", "e3"], names: ["A", "Reko Diq", "C"] });
    expect(reloaded.cursor).toBe("e77");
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

  it("gives each row's name, and the loaded data the rows come from", () => {
    const list = visibleOf({ ...INITIAL, view: "ignored" }, LISTS, null, []);
    expect(list).toMatchObject({ names: ["A", "B"], source: LISTS });
    const matches: SearchMatch[] = [{
      id: 2, nameNorm: null, name: "B", attention: "ignore", alsoCalled: [], place: "ignored", snoozeAt: null, wikiTitle: null, wikiPageviewsMonthly: null,
    }];
    const found = visibleOf({ ...INITIAL, search: "b" }, LISTS, matches, []);
    expect(found).toMatchObject({ names: ["B"], source: matches });
    const groups = [{ canonical: { id: "5", name: "Fed", type: "org", mentions14d: 1 }, members: [], reason: "wiki" as const, wikiTitle: null, storedAlias: null }];
    expect(visibleOf({ ...INITIAL, view: "duplicates" }, LISTS, null, groups)).toMatchObject({ keys: ["g5"], names: ["Fed"], source: groups });
    expect(visibleOf({ ...INITIAL, view: "tracked" }, LISTS, null, []).source).toBe(LISTS);
  });
});

describe("emptyText", () => {
  it("names the search, else the view", () => {
    expect(emptyText("review", "Kes ")).toBe("No name matches “Kes ”.");
    expect(emptyText("snoozed", "")).toBe("No snoozed names.");
    expect(emptyText("duplicates", "")).toMatch(/^No duplicates to check\./);
  });
});
