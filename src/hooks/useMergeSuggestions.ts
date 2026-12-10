"use client";

import { useState, useEffect } from "react";
import type { MergeGroupData } from "@/components/entities/types";

const REASONS = new Set(["alias", "wiki", "alias+wiki"]);

function isStoredAlias(value: unknown): boolean {
  if (value === null) return true;
  if (typeof value !== "object") return false;
  const a = value as { name?: unknown; of?: unknown };
  return typeof a.name === "string" && typeof a.of === "string";
}

function isGroup(value: unknown): value is MergeGroupData {
  if (typeof value !== "object" || value === null) return false;
  const g = value as Partial<MergeGroupData>;
  return (
    typeof g.canonical?.name === "string" &&
    Array.isArray(g.members) &&
    typeof g.reason === "string" &&
    REASONS.has(g.reason) &&
    (g.wikiTitle === null || typeof g.wikiTitle === "string") &&
    isStoredAlias(g.storedAlias)
  );
}

/** Validates the /api/entities/merges body at the module boundary. Throws on a wrong shape. */
export function parseMergeGroups(body: unknown): MergeGroupData[] {
  const groups = (body as { groups?: unknown } | null)?.groups;
  if (!Array.isArray(groups) || !groups.every(isGroup)) {
    throw new Error("Unexpected merge suggestions response");
  }
  return groups;
}

export interface MergeSuggestionsState {
  groups: MergeGroupData[];
  loading: boolean;
  error: string | null;
  dbUnconfigured: boolean;
}

const IDLE: MergeSuggestionsState = { groups: [], loading: false, error: null, dbUnconfigured: false };

const MERGES_URL = "/api/entities/merges?limit=200";

// Fetched only while `enabled` (an admin on the Entities screen), and again
// each time `version` changes (after a Combine or a No).
export function useMergeSuggestions(enabled: boolean, version: number): MergeSuggestionsState {
  const [state, setState] = useState<MergeSuggestionsState>(IDLE);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    async function load() {
      setState((prev) => ({ ...prev, loading: true, error: null }));
      try {
        const res = await fetch(MERGES_URL, { cache: "no-store" });
        if (res.status === 503) {
          if (!cancelled) setState({ ...IDLE, dbUnconfigured: true });
          return;
        }
        if (!res.ok) throw new Error(`Failed to load merge suggestions (${res.status})`);
        const groups = parseMergeGroups(await res.json());
        if (!cancelled) setState({ ...IDLE, groups });
      } catch (e) {
        const error = e instanceof Error ? e.message : "Failed to load merge suggestions";
        if (!cancelled) setState({ ...IDLE, error });
      }
    }
    // Detached on purpose: load() catches everything and reports through state.
    load();
    return () => { cancelled = true; };
  }, [enabled, version]);

  return state;
}
