import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  combineStep, groupApartSteps, groupCombineSteps, levelStep, noStep, runSteps, separateMemberStep, StepsError,
} from "../name-requests";
import type { NameTarget } from "../types";

type Call = { url: string; method: string; body: unknown };
let calls: Call[] = [];
let nextId = 100;
let failedPatches = 0;
const BEFORE = { snoozeAt: "2026-11-20T00:00:00.000Z", returnedAt: "2026-11-27T00:00:00.000Z" };

function respond(status: number, body: unknown) {
  return { ok: status < 400, status, text: async () => JSON.stringify(body) };
}

beforeEach(() => {
  calls = [];
  nextId = 100;
  failedPatches = 0;
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    calls.push({ url, method: String(init.method), body });
    if (url === "/api/candidates") return respond(200, { id: nextId++ });
    if (init.method === "PATCH" && failedPatches > 0) {
      failedPatches -= 1;
      return respond(503, { error: "Database unavailable" });
    }
    if (url === "/api/entities/66") return respond(200, { ok: true });
    if (url === "/api/entities/67") return respond(200, { ok: true, before: { snoozeAt: "soon", returnedAt: null } });
    if (url === "/api/entities/68") return respond(200, { ok: true, before: { snoozeAt: "1", returnedAt: null } });
    if (init.method === "PATCH") return respond(200, { ok: true, before: BEFORE });
    if (body.mainId === 409) return respond(409, { error: "Separate AOC first." });
    if (url === "/api/entities/combine" && body.mainId === 8) return respond(200, { ok: true, previousLevel: null, level: "watch", previousDates: BEFORE });
    if (url === "/api/entities/combine" && body.mainId === 9) return respond(200, { ok: true });
    if (url === "/api/entities/combine" && body.mainId === 10) return respond(200, { ok: true, previousLevel: "snooze", level: "watch", previousDates: BEFORE });
    if (url === "/api/entities/combine" && body.mainId === 11) return respond(200, { ok: true, previousLevel: "priority", level: "priority", previousDates: BEFORE });
    if (url === "/api/entities/combine" && body.mainId === 12) return respond(200, { ok: true, previousLevel: null, level: "watch" });
    if (url === "/api/entities/combine" && body.mainId === 13) return respond(200, { ok: true, previousLevel: null, level: "watch", previousDates: null });
    if (url === "/api/entities/combine" && body.mainId === 14) return respond(200, { ok: true, previousLevel: null, level: "watch", previousDates: { snoozeAt: null } });
    if (body.mainId === 503) return respond(503, { error: "Database unavailable" });
    if (body.mainId === 401) return respond(401, { error: "Unauthorized" });
    if (body.mainId === 504) throw new TypeError("Failed to fetch");
    if (url === "/api/entities/combine") return respond(200, { ok: true, previousLevel: "watch", level: "watch", previousDates: BEFORE });
    return respond(200, { ok: true });
  }));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const entity = (id: number, attention: NameTarget["attention"] = null): NameTarget => ({ id, nameNorm: null, name: `E${id}`, attention });
const candidate = (norm: string): NameTarget => ({ id: null, nameNorm: norm, name: norm, attention: null });
const sent = () => calls.map((c) => `${c.method} ${c.url} ${JSON.stringify(c.body)}`);

describe("level steps", () => {
  it("patches an entity and undoes to its old level", async () => {
    const undo = await runSteps([levelStep(entity(7, "watch"), "ignore")]);
    await runSteps(undo);
    expect(sent()).toEqual([
      'PATCH /api/entities/7 {"attention":"ignore"}',
      'PATCH /api/entities/7 {"attention":"watch","snoozeAt":"2026-11-20T00:00:00.000Z","returnedAt":"2026-11-27T00:00:00.000Z"}',
    ]);
  });

  it("throws on a level answer without the snooze dates, or with a date that is not ISO", async () => {
    for (const id of [66, 67, 68]) {
      await expect(runSteps([levelStep(entity(id), "watch")])).rejects.toThrow("Unexpected response");
    }
  });

  it("posts a candidate and undoes with a PATCH of the new id to no level", async () => {
    const undo = await runSteps([levelStep(candidate("kestrel"), "snooze")]);
    await runSteps(undo);
    expect(sent()).toEqual([
      'POST /api/candidates {"nameNorm":"kestrel","attention":"snooze"}',
      'PATCH /api/entities/100 {"attention":null}',
    ]);
  });
});

describe("combine, No and separate", () => {
  it("gets an id for a candidate first, then combines; undo separates each name", async () => {
    const undo = await runSteps([combineStep(entity(1), [candidate("kestrel"), entity(2)])]);
    await runSteps(undo);
    expect(sent()).toEqual([
      'POST /api/candidates {"nameNorm":"kestrel","attention":null}',
      'POST /api/entities/combine {"mainId":1,"memberIds":[100,2]}',
      'POST /api/entities/separate {"id":100,"fromId":1,"undo":true}',
      'POST /api/entities/separate {"id":2,"fromId":1,"undo":true}',
    ]);
  });

  it("stores a No and undoes it", async () => {
    const undo = await runSteps([noStep(entity(3), entity(4))]);
    await runSteps(undo);
    expect(sent()).toEqual([
      'POST /api/entities/separate {"id":3,"fromId":4,"undo":false}',
      'POST /api/entities/separate {"id":3,"fromId":4,"undo":true}',
    ]);
  });

  it("undoes a combine that raised the main's level with a PATCH back to the old level", async () => {
    const undo = await runSteps([combineStep(entity(8), [entity(2)])]);
    await runSteps(undo);
    expect(sent().slice(1)).toEqual([
      'POST /api/entities/separate {"id":2,"fromId":8,"undo":true}',
      'PATCH /api/entities/8 {"attention":null,"snoozeAt":"2026-11-20T00:00:00.000Z","returnedAt":"2026-11-27T00:00:00.000Z"}',
    ]);
  });

  it("throws on a combine answer without the levels or the main's snooze dates", async () => {
    await expect(runSteps([combineStep(entity(9), [entity(2)])])).rejects.toThrow("Unexpected response");
    for (const id of [12, 13, 14]) {
      await expect(runSteps([combineStep(entity(id), [entity(2)])])).rejects.toThrow("Unexpected response");
    }
  });

  it("separates a combined name; undo removes the stored No, then combines again", async () => {
    const undo = await runSteps([separateMemberStep(5, 1, "watch")]);
    await runSteps(undo);
    expect(sent()).toEqual([
      'POST /api/entities/separate {"id":5,"fromId":1,"undo":false}',
      'POST /api/entities/separate {"id":5,"fromId":1,"undo":true}',
      'POST /api/entities/combine {"mainId":1,"memberIds":[5]}',
    ]);
  });

  it("keeps the main's level as it is when the undo of a Separate combines again", async () => {
    const undo = await runSteps([separateMemberStep(5, 10, "snooze")]);
    calls = [];
    expect(await runSteps(undo)).toEqual([]);
    expect(sent()).toEqual([
      'POST /api/entities/separate {"id":5,"fromId":10,"undo":true}',
      'POST /api/entities/combine {"mainId":10,"memberIds":[5]}',
      'PATCH /api/entities/10 {"attention":"snooze","snoozeAt":"2026-11-20T00:00:00.000Z","returnedAt":"2026-11-27T00:00:00.000Z"}',
    ]);
  });

  it("puts back the main's level of the Separate, also when an earlier try raised it", async () => {
    const undo = await runSteps([separateMemberStep(5, 11, "snooze")]);
    calls = [];
    await runSteps(undo);
    expect(sent().slice(2)).toEqual([
      'PATCH /api/entities/11 {"attention":"snooze","snoozeAt":"2026-11-20T00:00:00.000Z","returnedAt":"2026-11-27T00:00:00.000Z"}',
    ]);
  });

  it("drops the level step of a Separate's Undo for good when its combine did not run", async () => {
    const undo = await runSteps([separateMemberStep(5, 10, "snooze")]);
    calls = [];
    const error = await runSteps(undo.slice(2)).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(StepsError);
    expect((error as StepsError).message).toBe("The combine of this Undo did not run.");
    expect((error as StepsError).retry).toBe(false);
    expect(sent()).toEqual([]);
  });

  it("sends only the failed level PATCH when the Undo of a Separate is tried again", async () => {
    const undo = await runSteps([separateMemberStep(5, 10, "snooze")]);
    failedPatches = 1;
    const error = await runSteps(undo).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(StepsError);
    expect((error as StepsError).retry).toBe(true);
    calls = [];
    await runSteps((error as StepsError).remaining);
    expect(sent()).toEqual(['PATCH /api/entities/10 {"attention":"snooze","snoozeAt":"2026-11-20T00:00:00.000Z","returnedAt":"2026-11-27T00:00:00.000Z"}']);
  });

  it("combines a duplicate group with a No for each unchecked name, and undoes each request", async () => {
    const undo = await runSteps(groupCombineSteps(1, [2], [3]));
    await runSteps(undo);
    expect(sent()).toEqual([
      'POST /api/entities/combine {"mainId":1,"memberIds":[2]}',
      'POST /api/entities/separate {"id":3,"fromId":1,"undo":false}',
      'POST /api/entities/separate {"id":3,"fromId":1,"undo":true}',
      'POST /api/entities/separate {"id":2,"fromId":1,"undo":true}',
    ]);
  });

  it("keeps each pair of a group apart, and undoes each No", async () => {
    const undo = await runSteps(groupApartSteps([1, 2, 3]));
    expect(sent().map((s) => s.split(" ").slice(2).join(" "))).toEqual([
      '{"id":1,"fromId":2,"undo":false}', '{"id":1,"fromId":3,"undo":false}', '{"id":2,"fromId":3,"undo":false}',
    ]);
    expect(undo).toHaveLength(3);
  });
});

describe("runSteps", () => {
  it("runs in order, undoes the last step first, and stops at the first failure with its message", async () => {
    const undo = await runSteps([levelStep(entity(1), "watch"), levelStep(entity(2), "watch")]);
    calls = [];
    await runSteps(undo);
    expect(calls.map((c) => c.url)).toEqual(["/api/entities/2", "/api/entities/1"]);

    calls = [];
    await expect(runSteps([combineStep(entity(409), [entity(2)]), levelStep(entity(3), "watch")])).rejects.toThrow("Separate AOC first.");
    expect(calls).toHaveLength(1);
  });

  it("on a failure, keeps the undo of the finished steps and the steps not done", async () => {
    const failing = combineStep(entity(409), [entity(2)]);
    const last = levelStep(entity(3), "watch");
    const error = await runSteps([levelStep(entity(1), "watch"), failing, last]).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(StepsError);
    const { undo, remaining } = error as StepsError;
    expect(remaining).toEqual([failing, last]);
    calls = [];
    await runSteps(undo);
    expect(sent()).toEqual(['PATCH /api/entities/1 {"attention":null,"snoozeAt":"2026-11-20T00:00:00.000Z","returnedAt":"2026-11-27T00:00:00.000Z"}']);
  });

  it("says a failed step can work later on a network error, a 5xx or a 401, and not on a 409", async () => {
    const retryOf = async (mainId: number) => {
      const error = await runSteps([combineStep(entity(mainId), [entity(2)])]).catch((e: unknown) => e);
      return (error as StepsError).retry;
    };
    expect(await retryOf(409)).toBe(false);
    expect(await retryOf(401)).toBe(true);
    expect(await retryOf(503)).toBe(true);
    expect(await retryOf(504)).toBe(true);
  });
});
