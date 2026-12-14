"use client";

import { useEffect, useState } from "react";
import type { AiTaggingStatus } from "@/lib/ai/tagging";

export type AiTaggingLoad =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; tagging: AiTaggingStatus };

/** Pure. Checks the shape of a /api/ai/tagging answer; throws when it is wrong. */
export function parseAiTagging(data: unknown): AiTaggingStatus {
  if (typeof data !== "object" || data === null) throw new Error("Unexpected AI tagging answer");
  const obj = data as Record<string, unknown>;
  const startedOk = obj.startedAt === null || (typeof obj.startedAt === "string" && !Number.isNaN(Date.parse(obj.startedAt)));
  if (!startedOk || typeof obj.untagged !== "number") throw new Error("Unexpected AI tagging answer");
  return { startedAt: obj.startedAt as string | null, untagged: obj.untagged };
}

/** Pure. The sentence an AI empty state shows under "No AI ... yet." */
export function taggingLine(tagging: AiTaggingStatus): string {
  if (tagging.startedAt === null) return "AI tagging has not run yet. It starts with the next ingest run.";
  const date = new Date(tagging.startedAt).toLocaleDateString("en-US", {
    month: "short", day: "numeric", year: "numeric", timeZone: "UTC",
  });
  if (tagging.untagged === 0) return `AI tagging started on ${date}.`;
  return `AI tagging started on ${date} and is still running: ${tagging.untagged.toLocaleString("en-US")} articles left to check.`;
}

async function fetchAiTagging(): Promise<AiTaggingStatus> {
  const res = await fetch("/api/ai/tagging", { cache: "no-store" });
  if (!res.ok) throw new Error(`AI tagging status unavailable (${res.status})`);
  return parseAiTagging(await res.json());
}

/** Loads the tagging status once, for an AI empty state. */
export function useAiTagging(): AiTaggingLoad {
  const [load, setLoad] = useState<AiTaggingLoad>({ status: "loading" });
  useEffect(() => {
    let live = true;
    // Detached: both outcomes land in state; `live` drops an answer after unmount.
    void fetchAiTagging().then(
      (tagging) => { if (live) setLoad({ status: "ready", tagging }); },
      (e: Error) => { if (live) setLoad({ status: "error", message: e.message }); },
    );
    return () => { live = false; };
  }, []);
  return load;
}
