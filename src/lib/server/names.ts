import type { Sql } from "./db";

// The owner's decisions on names (docs/entities-spec.md). entities.attention
// is the level. status and followed are derived from it for the other tabs,
// and are written only through levelColumns.

export const LEVELS = ["priority", "watch", "snooze", "ignore"] as const;
export type Level = (typeof LEVELS)[number];

export function isLevel(value: unknown): value is Level {
  return typeof value === "string" && (LEVELS as readonly string[]).includes(value);
}

export interface LevelColumns {
  status: "tracked" | "dismissed";
  followed: boolean;
}

/** Pure. A merged entity is hidden from the other tabs like an ignored one,
 * and only an unmerged Priority or Watch name counts as followed. */
export function levelColumns(attention: Level | null, mergedInto: number | null): LevelColumns {
  const merged = mergedInto !== null;
  if (attention === "ignore" || merged) return { status: "dismissed", followed: false };
  return { status: "tracked", followed: attention === "priority" || attention === "watch" };
}

function toMergedInto(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  return Number(value);
}

/** Sets the level and its derived columns. Snooze starts the snooze clock
 * and clears an earlier return. Returns false when no entity has the id. */
export async function setLevel(sql: Sql, id: number, attention: Level | null, now: Date): Promise<boolean> {
  const rows = await sql`SELECT merged_into FROM entities WHERE id = ${id}`;
  if (rows.length === 0) return false;
  const cols = levelColumns(attention, toMergedInto(rows[0].merged_into));
  const snooze = attention === "snooze";
  await sql`
    UPDATE entities SET
      attention = ${attention},
      status = ${cols.status},
      followed = ${cols.followed},
      snooze_at = CASE WHEN ${snooze}::boolean THEN ${now.toISOString()}::timestamptz ELSE snooze_at END,
      returned_at = CASE WHEN ${snooze}::boolean THEN NULL ELSE returned_at END
    WHERE id = ${id}
  `;
  return true;
}
