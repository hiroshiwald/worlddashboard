"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Focus, NameLists, SearchMatch } from "@/components/names/types";
import { runSteps, StepsError, type Step } from "@/components/names/name-requests";
import { isIgnoredRow, isMatch, isNameRow } from "@/components/names/name-shapes";

// Data of the Entities screen: GET /api/names, its search, and the owner's
// actions with Undo (docs/entities-spec.md 4.1, 4.2, 5.4 to 5.8).

const SEARCH_DEBOUNCE_MS = 300;
const ROW_LISTS = ["review", "mylist", "snoozed"] as const;

function isListOf(value: unknown, check: (v: unknown) => boolean): boolean {
  return Array.isArray(value) && value.every(check);
}

/** Validates the GET /api/names body at the module boundary. */
export function parseNameLists(body: unknown): NameLists {
  if (typeof body !== "object" || body === null) throw new Error("Unexpected names response");
  const record = body as Record<string, unknown>;
  for (const key of ROW_LISTS) {
    if (!isListOf(record[key], isNameRow)) throw new Error("Unexpected names response");
  }
  if (!isListOf(record.ignored, isIgnoredRow)) throw new Error("Unexpected names response");
  return body as NameLists;
}

/** Validates the GET /api/names?q= body. */
export function parseMatches(body: unknown): SearchMatch[] {
  const matches = (body as { matches?: unknown } | null)?.matches;
  if (!isListOf(matches, isMatch)) throw new Error("Unexpected search response");
  return matches as SearchMatch[];
}

function messageOf(err: unknown, fallback: string): string {
  if (err instanceof Error) return err.message;
  return fallback;
}

export interface NameListsState {
  lists: NameLists | null;
  loading: boolean;
  error: string | null;
  unconfigured: boolean;
}

/** Loads the lists, and again each time `version` changes. Keeps the shown
 * lists while a reload runs. */
export function useNameLists(version: number): NameListsState {
  const [state, setState] = useState<NameListsState>({ lists: null, loading: true, error: null, unconfigured: false });
  useEffect(() => {
    let cancelled = false;
    async function load() {
      setState((prev) => ({ ...prev, loading: true, error: null }));
      try {
        const res = await fetch("/api/names", { cache: "no-store" });
        if (res.status === 503) {
          if (!cancelled) setState({ lists: null, loading: false, error: null, unconfigured: true });
          return;
        }
        if (!res.ok) throw new Error(`Could not load names (${res.status})`);
        const lists = parseNameLists(await res.json());
        if (!cancelled) setState({ lists, loading: false, error: null, unconfigured: false });
      } catch (e) {
        if (!cancelled) setState((prev) => ({ ...prev, loading: false, error: messageOf(e, "Could not load names") }));
      }
    }
    // Detached on purpose: load() catches everything and reports through state.
    load();
    return () => {
      cancelled = true;
    };
  }, [version]);
  return state;
}

/** Up to 50 matches for the search text, 300 ms after the last keystroke.
 * null while the box is empty. */
export function useNameSearch(text: string, version: number): { matches: SearchMatch[] | null; error: string | null } {
  const [state, setState] = useState<{ matches: SearchMatch[] | null; error: string | null }>({ matches: null, error: null });
  useEffect(() => {
    const q = text.trim();
    if (q === "") {
      setState({ matches: null, error: null });
      return;
    }
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/names?q=${encodeURIComponent(q)}`, { cache: "no-store" });
        if (!res.ok) throw new Error(`Search failed (${res.status})`);
        const matches = parseMatches(await res.json());
        if (!cancelled) setState({ matches, error: null });
      } catch (e) {
        if (!cancelled) setState({ matches: [], error: messageOf(e, "Search failed") });
      }
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [text, version]);
  return state;
}

export interface NameActions {
  busy: boolean;
  errors: string[];
  toast: string | null;
  canUndo: boolean;
  /** `focus` is the row the cursor goes back to after an Undo (mockup save(ids)).
   * Resolves to true when every step ran. */
  run: (steps: Step[], text: string, focus: Focus) => Promise<boolean>;
  /** Resolves to the action's row when its Undo ran, else null. */
  undo: () => Promise<Focus | null>;
  dismissErrors: () => void;
  dismissToast: () => void;
}

interface UndoEntry {
  steps: Step[];
  focus: Focus;
}

export const BUSY_MESSAGE = "The last change is still being saved. Try again in a moment.";
export const UNDO_GONE_MESSAGE = "This change can no longer be undone.";

/** What Undo keeps after a failed run: the undo of an action's finished
 * steps, or the steps of an Undo that did not run when they can work later. */
function keptAfterFailure(e: unknown, isUndo: boolean): Step[] {
  if (!(e instanceof StepsError)) return [];
  if (!isUndo) return e.undo;
  if (e.retry) return e.remaining;
  return [];
}

function failureMessages(e: unknown, isUndo: boolean): string[] {
  const message = messageOf(e, "The request failed");
  if (isUndo && e instanceof StepsError && !e.retry) return [message, UNDO_GONE_MESSAGE];
  return [message];
}

/** Runs steps in sequence, one run at a time, and keeps the Undo stack. A
 * failure stops the steps, keeps what can still be undone, and shows the
 * error (spec 5.7). Either way `onChanged` reloads, so the screen shows the truth. */
function useStepRunner(onChanged: () => void) {
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const [undoCount, setUndoCount] = useState(0);
  const undoStack = useRef<UndoEntry[]>([]);
  const busyRef = useRef(false);
  const addErrors = useCallback((messages: string[]) => setErrors((prev) => [...prev, ...messages]), []);

  /** True when every step ran. An action's undo goes on the stack; an Undo's does not. */
  const execute = useCallback(async (steps: Step[], focus: Focus, isUndo: boolean): Promise<boolean> => {
    busyRef.current = true;
    setBusy(true);
    try {
      const undo = await runSteps(steps);
      if (!isUndo) undoStack.current.push({ steps: undo, focus });
      return true;
    } catch (e) {
      const kept = keptAfterFailure(e, isUndo);
      if (kept.length > 0) undoStack.current.push({ steps: kept, focus });
      addErrors(failureMessages(e, isUndo));
      return false;
    } finally {
      busyRef.current = false;
      setBusy(false);
      setUndoCount(undoStack.current.length);
      onChanged();
    }
  }, [onChanged, addErrors]);
  return { busy, busyRef, errors, setErrors, addErrors, undoCount, undoStack, execute };
}

/** The owner's actions with their toast and Undo. A run while another runs
 * is refused with a message. */
export function useNameActions(onChanged: () => void): NameActions {
  const { busy, busyRef, errors, setErrors, addErrors, undoCount, undoStack, execute } = useStepRunner(onChanged);
  const [toast, setToast] = useState<string | null>(null);
  const refuseWhenBusy = useCallback((): boolean => {
    if (!busyRef.current) return false;
    addErrors([BUSY_MESSAGE]);
    return true;
  }, [busyRef, addErrors]);
  const run = useCallback(async (steps: Step[], text: string, focus: Focus): Promise<boolean> => {
    if (refuseWhenBusy()) return false;
    setToast(null);
    const done = await execute(steps, focus, false);
    if (done) setToast(text);
    return done;
  }, [execute, refuseWhenBusy]);
  const undo = useCallback(async (): Promise<Focus | null> => {
    if (refuseWhenBusy()) return null;
    const last = undoStack.current.pop();
    if (last === undefined) return null;
    setToast(null);
    if (await execute(last.steps, last.focus, true)) return last.focus;
    return null;
  }, [execute, refuseWhenBusy, undoStack]);
  const dismissErrors = useCallback(() => setErrors([]), [setErrors]);
  const dismissToast = useCallback(() => setToast(null), []);
  return { busy, errors, toast, canUndo: undoCount > 0, run, undo, dismissErrors, dismissToast };
}
