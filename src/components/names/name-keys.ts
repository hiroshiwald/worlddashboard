import type { Level } from "./types";

// The keys of the Entities screen (docs/entities-mockup.html keyAction).

export type KeyCommand =
  | "next" | "prev" | "select" | "combine" | "apart" | "open" | "search" | "undo" | "close" | "clear" | Level;

export interface KeyContext {
  /** The Duplicates view, with no search. */
  dup: boolean;
  panel: boolean;
  admin: boolean;
}

const MOVE: Record<string, KeyCommand> = { j: "next", k: "prev", "/": "search", enter: "open" };
const ADMIN_ROW: Record<string, KeyCommand> = { x: "select", c: "combine" };
const ADMIN_DUP: Record<string, KeyCommand> = { x: "select", c: "combine", n: "apart" };
const LEVEL_KEYS: Record<string, Level> = { p: "priority", w: "watch", s: "snooze", i: "ignore" };

/** The command a key runs, or null. `key` is KeyboardEvent.key in lower case. */
export function keyCommand(key: string, ctx: KeyContext): KeyCommand | null {
  if (key === "escape") {
    if (ctx.panel) return "close";
    return "clear";
  }
  if (ctx.admin && key === "z") return "undo";
  if (ctx.admin && !ctx.dup && Object.hasOwn(LEVEL_KEYS, key)) return LEVEL_KEYS[key];
  if (ctx.panel) return null;
  if (Object.hasOwn(MOVE, key)) return MOVE[key];
  if (!ctx.admin) return null;
  if (ctx.dup && Object.hasOwn(ADMIN_DUP, key)) return ADMIN_DUP[key];
  if (!ctx.dup && Object.hasOwn(ADMIN_ROW, key)) return ADMIN_ROW[key];
  return null;
}
