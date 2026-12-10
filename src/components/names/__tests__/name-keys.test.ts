import { describe, it, expect } from "vitest";
import { keyCommand } from "../name-keys";

const LIST = { dup: false, panel: false, admin: true };

describe("keyCommand", () => {
  it("maps the keys of a name list", () => {
    expect(["j", "k", "x", "c", "/", "enter", "z"].map((k) => keyCommand(k, LIST)))
      .toEqual(["next", "prev", "select", "combine", "search", "open", "undo"]);
    expect(["p", "w", "s", "i"].map((k) => keyCommand(k, LIST))).toEqual(["priority", "watch", "snooze", "ignore"]);
    expect(keyCommand("n", LIST)).toBeNull();
    expect(keyCommand("escape", LIST)).toBe("clear");
  });

  it("keeps only the level keys, Z and Esc while the panel is open", () => {
    const panel = { ...LIST, panel: true };
    expect(["j", "x", "enter", "/"].map((k) => keyCommand(k, panel))).toEqual([null, null, null, null]);
    expect(["p", "z", "escape"].map((k) => keyCommand(k, panel))).toEqual(["priority", "undo", "close"]);
  });

  it("maps the keys of Duplicates", () => {
    const dup = { ...LIST, dup: true };
    expect(["j", "k", "x", "/", "c", "n", "enter", "z"].map((k) => keyCommand(k, dup)))
      .toEqual(["next", "prev", "select", "search", "combine", "apart", "open", "undo"]);
    expect(keyCommand("p", dup)).toBeNull();
  });

  it("gives a reader only the keys that move, open and search", () => {
    const reader = { ...LIST, admin: false };
    expect(["j", "k", "enter", "/", "escape"].map((k) => keyCommand(k, reader))).toEqual(["next", "prev", "open", "search", "clear"]);
    expect(["x", "c", "z", "p"].map((k) => keyCommand(k, reader))).toEqual([null, null, null, null]);
  });
});
