"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { NameLists, SearchMatch } from "@/components/names/types";
import { runSteps, type Step } from "@/components/names/name-requests";

// Data of the Entities screen: GET /api/names, its search, and the owner's
// actions with Undo (docs/entities-spec.md 4.1, 4.2, 5.4 to 5.8).

const SEARCH_DEBOUNCE_MS = 300;
const LIST_KEYS = ["review", "mylist", "snoozed", "ignored"] as const;

function isNamed(value: unknown): boolean {
  if (typeof value !== "object" || value === null) return false;
  const row = value as { name?: unknown; alsoCalled?: unknown };
  return typeof row.name === "string" && Array.isArray(row.alsoCalled);
}

/** Validates the GET /api/names body at the module boundary. */
export function parseNameLists(body: unknown): NameLists {
  if (typeof body !== "object" || body === null) throw new Error("Unexpected names response");
  const record = body as Record<string, unknown>;
  for (const key of LIST_KEYS) {
    const list = record[key];
    if (!Array.isArray(list) || !list.every(isNamed)) throw new Error("Unexpected names response");
  }
  return body as NameLists;
}

/** Validates the GET /api/names?q= body. */
export function parseMatches(body: unknown): SearchMatch[] {
  const matches = (body as { matches?: unknown } | null)?.matches;
  if (!Array.isArray(matches) || !matches.every(isNamed)) throw new Error("Unexpected search response");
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
  run: (steps: Step[], text: string) => Promise<void>;
  undo: () => Promise<void>;
  dismissErrors: () => void;
  dismissToast: () => void;
}

/** Runs one action's steps in sequence. Success pushes its Undo and shows
 * the toast. A failure stops the steps and shows the error (spec 5.7).
 * Either way `onChanged` reloads the lists, so the screen shows the truth. */
export function useNameActions(onChanged: () => void): NameActions {
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const [toast, setToast] = useState<string | null>(null);
  const [undoCount, setUndoCount] = useState(0);
  const undoStack = useRef<Step[][]>([]);
  const busyRef = useRef(false);

  const execute = useCallback(async (steps: Step[], text: string | null) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setToast(null);
    try {
      const undo = await runSteps(steps);
      if (text !== null) {
        undoStack.current.push(undo);
        setToast(text);
      }
    } catch (e) {
      setErrors((prev) => [...prev, messageOf(e, "The request failed")]);
    } finally {
      busyRef.current = false;
      setBusy(false);
      setUndoCount(undoStack.current.length);
      onChanged();
    }
  }, [onChanged]);

  const run = useCallback((steps: Step[], text: string) => execute(steps, text), [execute]);
  const undo = useCallback(async () => {
    const last = undoStack.current.pop();
    if (last === undefined) return;
    await execute(last, null);
  }, [execute]);
  const dismissErrors = useCallback(() => setErrors([]), []);
  const dismissToast = useCallback(() => setToast(null), []);
  return { busy, errors, toast, canUndo: undoCount > 0, run, undo, dismissErrors, dismissToast };
}
