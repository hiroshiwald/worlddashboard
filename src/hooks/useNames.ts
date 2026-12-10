"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { NameLists, SearchMatch } from "@/components/names/types";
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
  /** `key` is the row the cursor goes back to after an Undo (mockup save(ids)). */
  run: (steps: Step[], text: string, key: string) => Promise<void>;
  /** Resolves to the action's row key when its Undo ran, else null. */
  undo: () => Promise<string | null>;
  dismissErrors: () => void;
  dismissToast: () => void;
}

interface UndoEntry {
  steps: Step[];
  key: string;
}

export const BUSY_MESSAGE = "The last change is still being saved. Try again in a moment.";

/** What Undo keeps after a failed run: the undo of an action's finished
 * steps, or the steps of an Undo that did not run, to try them again. */
function keptAfterFailure(e: unknown, isUndo: boolean): Step[] {
  if (!(e instanceof StepsError)) return [];
  if (isUndo) return e.remaining;
  return e.undo;
}

/** Runs one action's steps in sequence. Success pushes its Undo and shows
 * the toast. A failure stops the steps, keeps the Undo of the steps that
 * finished, and shows the error (spec 5.7). Either way `onChanged` reloads
 * the lists, so the screen shows the truth. One run at a time: a second
 * one is refused with a message. */
export function useNameActions(onChanged: () => void): NameActions {
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const [toast, setToast] = useState<string | null>(null);
  const [undoCount, setUndoCount] = useState(0);
  const undoStack = useRef<UndoEntry[]>([]);
  const busyRef = useRef(false);

  /** True when every step ran. */
  const execute = useCallback(async (steps: Step[], text: string | null, key: string): Promise<boolean> => {
    busyRef.current = true;
    setBusy(true);
    setToast(null);
    try {
      const undo = await runSteps(steps);
      if (text !== null) {
        undoStack.current.push({ steps: undo, key });
        setToast(text);
      }
      return true;
    } catch (e) {
      const kept = keptAfterFailure(e, text === null);
      if (kept.length > 0) undoStack.current.push({ steps: kept, key });
      setErrors((prev) => [...prev, messageOf(e, "The request failed")]);
      return false;
    } finally {
      busyRef.current = false;
      setBusy(false);
      setUndoCount(undoStack.current.length);
      onChanged();
    }
  }, [onChanged]);

  const refuseWhenBusy = useCallback((): boolean => {
    if (!busyRef.current) return false;
    setErrors((prev) => [...prev, BUSY_MESSAGE]);
    return true;
  }, []);
  const run = useCallback(async (steps: Step[], text: string, key: string) => {
    if (refuseWhenBusy()) return;
    await execute(steps, text, key);
  }, [execute, refuseWhenBusy]);
  const undo = useCallback(async (): Promise<string | null> => {
    if (refuseWhenBusy()) return null;
    const last = undoStack.current.pop();
    if (last === undefined) return null;
    if (await execute(last.steps, null, last.key)) return last.key;
    return null;
  }, [execute, refuseWhenBusy]);
  const dismissErrors = useCallback(() => setErrors([]), []);
  const dismissToast = useCallback(() => setToast(null), []);
  return { busy, errors, toast, canUndo: undoCount > 0, run, undo, dismissErrors, dismissToast };
}
