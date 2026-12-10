import { isLevel, type Level, type NameTarget, type SnoozeDates } from "./types";

// The screen's write requests (docs/entities-spec.md 4.3 to 4.5, 5.4 to
// 5.6). A Step sends its requests and returns the Steps that undo them.

export type Step = () => Promise<Step[]>;

function errorOf(body: unknown): string | null {
  if (typeof body !== "object" || body === null) return null;
  const error = (body as { error?: unknown }).error;
  if (typeof error === "string") return error;
  return null;
}

/** A request the server answered with an error status. */
export class RequestError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

async function send(url: string, method: "POST" | "PATCH", body: unknown): Promise<unknown> {
  const res = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const text = await res.text();
  let data: unknown = null;
  if (text !== "") data = JSON.parse(text);
  if (!res.ok) throw new RequestError(errorOf(data) ?? `Request failed (${res.status})`, res.status);
  return data;
}

// The request does not fit the data as it is now (a bad body, a name that is
// gone, a name that is already combined), so sending it again cannot work.
const FINAL_STATUSES: ReadonlySet<number> = new Set([400, 404, 409]);

function canWorkLater(e: unknown): boolean {
  if (e instanceof RequestError) return !FINAL_STATUSES.has(e.status);
  return true;
}

function idOf(body: unknown): number {
  const id = (body as { id?: unknown } | null)?.id;
  if (typeof id !== "number" || !Number.isSafeInteger(id)) throw new Error("Unexpected response: no entity id");
  return id;
}

// Only the ISO form that the server answers: Date.parse also takes "1".
function isDateOrNull(value: unknown): boolean {
  if (value === null) return true;
  if (typeof value !== "string" || Number.isNaN(Date.parse(value))) return false;
  return new Date(value).toISOString() === value;
}

/** The snooze dates in an answer. Throws when they are not there. */
function snoozeDates(value: unknown): SnoozeDates {
  const v = value as { snoozeAt?: unknown; returnedAt?: unknown } | null;
  if (typeof value !== "object" || v === null || !isDateOrNull(v.snoozeAt) || !isDateOrNull(v.returnedAt)) {
    throw new Error("Unexpected response: no snooze dates");
  }
  return { snoozeAt: v.snoozeAt as string | null, returnedAt: v.returnedAt as string | null };
}

/** Sets a level. `restore` (an Undo) also writes the snooze dates from before
 * the change, so a snooze keeps its first day and a return keeps its mark.
 * Returns the snooze dates from before this change, for its Undo. */
async function patchLevel(id: number, attention: Level | null, restore: SnoozeDates | null): Promise<SnoozeDates> {
  let body: object = { attention };
  if (restore !== null) body = { attention, ...restore };
  const answer = await send(`/api/entities/${id}`, "PATCH", body);
  return snoozeDates((answer as { before?: unknown } | null)?.before);
}

async function decideCandidate(nameNorm: string, attention: Level | null): Promise<number> {
  return idOf(await send("/api/candidates", "POST", { nameNorm, attention }));
}

/** Spec 5.5: a candidate becomes an entity with no level, for its id. */
export async function ensureId(target: NameTarget): Promise<number> {
  if (target.id !== null) return target.id;
  return decideCandidate(target.nameNorm as string, null);
}

function patchStep(id: number, attention: Level | null, restore: SnoozeDates | null): Step {
  return async () => {
    await patchLevel(id, attention, restore);
    return [];
  };
}

/** Sets a level. Undo puts back the old level and snooze dates. A candidate
 * had neither: its Undo sets no level. */
export function levelStep(target: NameTarget, attention: Level): Step {
  return async () => {
    if (target.id === null) {
      const id = await decideCandidate(target.nameNorm as string, attention);
      return [patchStep(id, null, null)];
    }
    const before = await patchLevel(target.id, attention, null);
    return [patchStep(target.id, target.attention, before)];
  };
}

function separateStep(id: number, fromId: number, undo: boolean): Step {
  return async () => {
    await send("/api/entities/separate", "POST", { id, fromId, undo });
    return [];
  };
}

function levelOrNull(value: unknown): value is Level | null {
  return value === null || isLevel(value);
}

/** The combine answer: the main's level before and after (spec 3.2), and
 * its snooze dates, which a combine does not change. */
interface Combined {
  previousLevel: Level | null;
  level: Level | null;
  previousDates: SnoozeDates;
}

function combinedLevels(body: unknown): Combined {
  const b = body as { previousLevel?: unknown; level?: unknown; previousDates?: unknown } | null;
  if (b === null || !levelOrNull(b.previousLevel) || !levelOrNull(b.level)) {
    throw new Error("Unexpected response: no combined level");
  }
  return { previousLevel: b.previousLevel, level: b.level, previousDates: snoozeDates(b.previousDates) };
}

async function combine(mainId: number, memberIds: number[]): Promise<Combined> {
  return combinedLevels(await send("/api/entities/combine", "POST", { mainId, memberIds }));
}

/** Undo separates each name, and puts back the main's level when the combine raised it. */
function combineIdsStep(mainId: number, memberIds: number[]): Step {
  return async () => {
    const { previousLevel, level, previousDates } = await combine(mainId, memberIds);
    const undo = memberIds.map((id) => separateStep(id, mainId, true));
    if (previousLevel !== level) undo.push(patchStep(mainId, previousLevel, previousDates));
    return undo;
  };
}

/** Combine: the members join the main. Undo separates each again (spec 5.6). */
export function combineStep(main: NameTarget, members: NameTarget[]): Step {
  return async () => {
    const mainId = await ensureId(main);
    const memberIds: number[] = [];
    for (const member of members) memberIds.push(await ensureId(member));
    return combineIdsStep(mainId, memberIds)();
  };
}

function noIdsStep(aId: number, bId: number): Step {
  return async () => {
    await separateStep(aId, bId, false)();
    return [separateStep(aId, bId, true)];
  };
}

/** No: the two names stay apart. Undo removes the No. */
export function noStep(a: NameTarget, b: NameTarget): Step {
  return async () => {
    const aId = await ensureId(a);
    const bId = await ensureId(b);
    return noIdsStep(aId, bId)();
  };
}

/** The rest of a Separate's undo: combine again, then put back `mainLevel`
 * and the main's snooze dates when the combine answers another level. One
 * request per step, so a retry after a failure sends only the requests that
 * did not run. The level PATCH reads the last combine answer; it runs only
 * after a combine. */
function recombineSteps(mainId: number, id: number, mainLevel: Level | null): Step[] {
  let combined: Combined | null = null;
  const combineAgain: Step = async () => {
    combined = await combine(mainId, [id]);
    return [];
  };
  const restoreLevel: Step = async () => {
    // 409 makes it final: no retry of this step alone can run the combine.
    if (combined === null) throw new RequestError("The combine of this Undo did not run.", 409);
    if (combined.level !== mainLevel) await patchLevel(mainId, mainLevel, combined.previousDates);
    return [];
  };
  return [combineAgain, restoreLevel];
}

/** Separate a combined name from its main, which also stores a No. Undo
 * first removes the No (the name is not merged then), then combines again
 * and keeps the main at `mainLevel`, its level at the Separate. */
export function separateMemberStep(id: number, mainId: number, mainLevel: Level | null): Step {
  return async () => {
    await separateStep(id, mainId, false)();
    return [separateStep(id, mainId, true), ...recombineSteps(mainId, id, mainLevel)];
  };
}

/** Duplicates (spec 5.10): combine the kept names, and a No with the main
 * for each unchecked name. One step per request, so a failure keeps the
 * undo of the requests before it. */
export function groupCombineSteps(mainId: number, keptIds: number[], apartIds: number[]): Step[] {
  return [combineIdsStep(mainId, keptIds), ...apartIds.map((id) => noIdsStep(id, mainId))];
}

/** Not the same: a No for each pair of names. */
export function groupApartSteps(ids: number[]): Step[] {
  const steps: Step[] = [];
  for (let i = 0; i < ids.length; i += 1) {
    for (let j = i + 1; j < ids.length; j += 1) steps.push(noIdsStep(ids[i], ids[j]));
  }
  return steps;
}

/** A failed run: the undo of the steps that finished, the steps not done
 * (the failed one first), and whether sending them again can work. */
export class StepsError extends Error {
  constructor(message: string, readonly undo: Step[], readonly remaining: Step[], readonly retry: boolean) {
    super(message);
  }
}

/** Runs steps in order (spec 5.4) and returns their undo steps, last first.
 * Stops at the first failure and throws a StepsError with its message. */
export async function runSteps(steps: Step[]): Promise<Step[]> {
  const undo: Step[] = [];
  for (let i = 0; i < steps.length; i += 1) {
    try {
      undo.unshift(...(await steps[i]()));
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      throw new StepsError(message, undo, steps.slice(i), canWorkLater(e));
    }
  }
  return undo;
}
