"use client";

import { useCallback, useState } from "react";

// The admin's feed repair actions (POST /api/feed-repair).

export type RepairAction = "search" | "approve" | "reject" | "restore" | "keep" | "off" | "resume";

export interface RepairRequest {
  action: RepairAction;
  source?: string;
  url?: string;
}

export interface RepairNotice {
  /** The feed the notice is about; "" for a search run. */
  source: string;
  text: string;
  error: boolean;
}

export interface SearchRun {
  total: number;
  searched: number;
  withOffer: number;
  left: number;
}

function feeds(n: number): string {
  if (n === 1) return "1 feed";
  return `${n} feeds`;
}

/** Pure. What a search run did, in plain words. */
export function runSummary(run: SearchRun): string {
  if (run.total === 0) return "No feed needs a new address.";
  const parts = [`Searched ${run.searched} of ${feeds(run.total)}.`, `Found a working address for ${feeds(run.withOffer)}.`];
  if (run.left > 0) parts.push(`${feeds(run.left)} wait for the next search.`);
  return parts.join(" ");
}

/** Pure. Checks the shape of a search answer; throws when it is wrong. */
export function parseSearchRun(data: unknown): SearchRun {
  const r = (data ?? {}) as Record<string, unknown>;
  const values = [r.total, r.searched, r.withOffer, r.left];
  if (!values.every((v) => typeof v === "number")) throw new Error("Unexpected search answer");
  return r as unknown as SearchRun;
}

async function errorText(res: Response): Promise<string> {
  try {
    const data = (await res.json()) as Record<string, unknown> | null;
    if (typeof data?.error === "string") return data.error;
  } catch {
    // Not JSON: the status code says enough.
  }
  return `The action failed (HTTP ${res.status}).`;
}

/** Sends one action; resolves to the text to show, or null. */
async function perform(req: RepairRequest): Promise<string | null> {
  const res = await fetch("/api/feed-repair", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(req),
  });
  if (!res.ok) throw new Error(await errorText(res));
  if (req.action !== "search") return null;
  return runSummary(parseSearchRun(await res.json()));
}

/** One action at a time. `reload` loads the report again after each action,
 * also a refused one (the offer may have changed); the action stays pending
 * until the new report is on screen. */
export function useFeedRepair(reload: () => Promise<void>) {
  const [pending, setPending] = useState<string | null>(null);
  const [notice, setNotice] = useState<RepairNotice | null>(null);
  const send = useCallback((req: RepairRequest) => {
    const source = req.source ?? "";
    setPending(source);
    setNotice(null);
    // Detached: both outcomes land in state.
    perform(req)
      .then(
        (text) => {
          if (text !== null) setNotice({ source, text, error: false });
          return reload();
        },
        (e: Error) => {
          setNotice({ source, text: e.message, error: true });
          return reload();
        },
      )
      .finally(() => setPending(null));
  }, [reload]);
  return { pending, notice, send };
}
