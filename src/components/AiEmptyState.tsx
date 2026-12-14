"use client";

import { useAiTagging, taggingLine, type AiTaggingLoad } from "@/hooks/useAiTagging";

function detail(load: AiTaggingLoad): string {
  if (load.status === "loading") return "Checking AI tagging…";
  if (load.status === "error") return load.message;
  return taggingLine(load.tagging);
}

/** The empty state of every tab in AI mode: what is missing, and how far AI tagging has got. */
export default function AiEmptyState({ subject, dark }: { subject: string; dark: boolean }) {
  const load = useAiTagging();
  return (
    <div role="status" className="max-w-[1920px] mx-auto px-6 py-20 text-center">
      <p className={`text-sm ${dark ? "text-slate-300" : "text-gray-700"}`}>No {subject} yet.</p>
      <p className={`text-xs mt-1.5 ${dark ? "text-slate-500" : "text-gray-500"}`}>{detail(load)}</p>
    </div>
  );
}
