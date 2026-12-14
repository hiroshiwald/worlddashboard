"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { FeedState, FeedStatusReport } from "@/lib/server/feed-status";
import { withScope, type Scope } from "@/lib/ai/scope";

export type FeedStatusLoad =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; report: FeedStatusReport };

const STATES: FeedState[] = ["broken", "silent", "failing", "unchecked", "quiet", "off", "ok"];
const HOLDS = [null, "kept", "off"];

function isTime(value: unknown): boolean {
  return typeof value === "string" && !Number.isNaN(Date.parse(value));
}

function isTimeOrNull(value: unknown): boolean {
  if (value === null) return true;
  return isTime(value);
}

function isNumbers(values: unknown[]): boolean {
  return values.every((n) => typeof n === "number");
}

function isDay(value: unknown): boolean {
  if (typeof value !== "object" || value === null) return false;
  const d = value as Record<string, unknown>;
  return typeof d.day === "string" && isNumbers([d.arrived, d.checks, d.failures]);
}

function isCandidate(value: unknown): boolean {
  if (value === null) return true;
  if (typeof value !== "object") return false;
  const c = value as Record<string, unknown>;
  if (typeof c.url !== "string" || typeof c.method !== "string") return false;
  if (!isNumbers([c.itemsIn7d]) || !isTime(c.newestItemAt)) return false;
  return Array.isArray(c.titles) && c.titles.every((t) => typeof t === "string");
}

function isRepair(f: Record<string, unknown>): boolean {
  if (!HOLDS.includes(f.hold as string | null) || typeof f.replaced !== "boolean") return false;
  if (![f.approvedAt, f.searchedAt].every(isTimeOrNull)) return false;
  if (f.searchNote !== null && typeof f.searchNote !== "string") return false;
  return isCandidate(f.candidate);
}

function isFeed(value: unknown): boolean {
  if (typeof value !== "object" || value === null) return false;
  const f = value as Record<string, unknown>;
  if (typeof f.name !== "string" || !STATES.includes(f.state as FeedState)) return false;
  if (!isNumbers([f.in7d, f.in30d, f.read30d])) return false;
  if (![f.lastArrivalAt, f.lastCheckedAt, f.lastOkAt].every(isTimeOrNull)) return false;
  if (!isRepair(f)) return false;
  return Array.isArray(f.days) && f.days.every(isDay);
}

/** Pure. Checks the shape of a /api/feed-status answer; throws when it is wrong. */
export function parseFeedStatus(data: unknown): FeedStatusReport {
  if (typeof data !== "object" || data === null) throw new Error("Unexpected feed status answer");
  const obj = data as Record<string, unknown>;
  if (!isTime(obj.now) || !isTimeOrNull(obj.lastRunAt)) throw new Error("Unexpected feed status answer");
  if (!Array.isArray(obj.feeds) || !obj.feeds.every(isFeed)) throw new Error("Unexpected feed status answer");
  return obj as unknown as FeedStatusReport;
}

async function fetchFeedStatus(scope: Scope): Promise<FeedStatusReport> {
  const res = await fetch(withScope("/api/feed-status", scope), { cache: "no-store" });
  if (res.status === 503) throw new Error("The database is not configured yet.");
  if (!res.ok) throw new Error(`Failed to load feed status (${res.status})`);
  return parseFeedStatus(await res.json());
}

// A reload keeps a report on screen until the new answer arrives.
function keepReport(current: FeedStatusLoad): FeedStatusLoad {
  if (current.status === "ready") return current;
  return { status: "loading" };
}

/** Loads the report on mount, on reload(), and each time dataVersion changes
 * (the dashboard sets a new one after each collection run it sees). Only the
 * newest request may set the state: an older, slower answer is dropped.
 * In AI scope the server keeps the category "AI" feeds only. */
export function useFeedStatus(dataVersion: string | null, scope: Scope) {
  const [load, setLoad] = useState<FeedStatusLoad>({ status: "loading" });
  const latest = useRef(0);
  const reload = useCallback((): Promise<void> => {
    const id = ++latest.current;
    setLoad(keepReport);
    return fetchFeedStatus(scope).then(
      (report) => {
        if (id === latest.current) setLoad({ status: "ready", report });
      },
      (e: Error) => {
        if (id === latest.current) setLoad({ status: "error", message: e.message });
      },
    );
  }, [scope]);
  useEffect(() => {
    // Detached: both outcomes land in state.
    void reload();
  }, [reload, dataVersion]);
  return { load, reload };
}
