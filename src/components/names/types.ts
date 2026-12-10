// The screen reads the shapes GET /api/names returns (docs/entities-spec.md
// 4.1, 4.2). Type-only imports: no server code reaches the client bundle.
export type { Level } from "@/lib/server/names";
export type { AlsoCalled, IgnoredRow, ListKey, NameLists, NameRow, Place, SearchMatch } from "@/lib/server/name-lists";
export type { SnoozeDates } from "@/lib/server/names";
import type { Level } from "@/lib/server/names";
import type { ListKey } from "@/lib/server/name-lists";

export type NamesView = ListKey | "duplicates" | "tracked";

/** A name the owner can act on: an entity id, else a candidate's name_norm. */
export interface NameTarget {
  id: number | null;
  nameNorm: string | null;
  name: string;
  attention: Level | null;
}

/** A row the cursor goes to once it shows: its key, and its name for a
 * candidate, whose key changes when it becomes an entity. */
export interface Focus {
  key: string;
  name: string;
}

export function nameKey(target: { id: number | null; nameNorm: string | null }): string {
  if (target.id !== null) return `e${target.id}`;
  return `c${target.nameNorm}`;
}

export function isCandidateKey(key: string): boolean {
  return key.startsWith("c");
}

// The levels of src/lib/server/names.ts, for checks of server answers.
const LEVELS: readonly string[] = ["priority", "watch", "snooze", "ignore"] satisfies Level[];

export function isLevel(value: unknown): value is Level {
  return typeof value === "string" && LEVELS.includes(value);
}
