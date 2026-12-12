"use client";

import { useCallback, useEffect, useState } from "react";
import type { FeedState, FeedStatusReport } from "@/lib/server/feed-status";

export type FeedStatusLoad =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; report: FeedStatusReport };

const STATES: FeedState[] = ["broken", "failing", "unchecked", "ok"];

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

function isFeed(value: unknown): boolean {
  if (typeof value !== "object" || value === null) return false;
  const f = value as Record<string, unknown>;
  if (typeof f.name !== "string" || !STATES.includes(f.state as FeedState)) return false;
  if (!isNumbers([f.in7d, f.in30d, f.read30d])) return false;
  if (![f.lastArrivalAt, f.lastCheckedAt, f.lastOkAt].every(isTimeOrNull)) return false;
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

async function fetchFeedStatus(): Promise<FeedStatusReport> {
  const res = await fetch("/api/feed-status", { cache: "no-store" });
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
 * (the dashboard sets a new one after each collection run it sees). */
export function useFeedStatus(dataVersion: string | null) {
  const [load, setLoad] = useState<FeedStatusLoad>({ status: "loading" });
  const reload = useCallback(() => {
    setLoad(keepReport);
    // Detached: both outcomes land in state.
    fetchFeedStatus().then(
      (report) => setLoad({ status: "ready", report }),
      (e: Error) => setLoad({ status: "error", message: e.message }),
    );
  }, []);
  useEffect(() => {
    reload();
  }, [reload, dataVersion]);
  return { load, reload };
}
