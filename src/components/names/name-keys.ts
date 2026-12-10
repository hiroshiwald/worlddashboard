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

// Every control that takes typed text, also the header's password field.
const TEXT_ENTRY = 'input:not([type="checkbox"]):not([type="radio"]), select, textarea, [contenteditable]';

export function isTextEntry(target: EventTarget | null): boolean {
  return target instanceof Element && target.matches(TEXT_ENTRY);
}

/** Keys do nothing with a modifier, in a text field, or while a dialog is open. */
export function skipKey(ev: KeyboardEvent, dialogOpen: boolean): boolean {
  if (ev.defaultPrevented || ev.ctrlKey || ev.metaKey || ev.altKey || dialogOpen) return true;
  return isTextEntry(ev.target);
}
