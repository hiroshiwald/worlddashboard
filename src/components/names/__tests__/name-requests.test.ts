import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { combineStep, groupApartStep, groupCombineStep, levelStep, noStep, runSteps, separateMemberStep } from "../name-requests";
import type { NameTarget } from "../types";

type Call = { url: string; method: string; body: unknown };
let calls: Call[] = [];
let nextId = 100;

function respond(status: number, body: unknown) {
  return { ok: status < 400, status, text: async () => JSON.stringify(body) };
}

beforeEach(() => {
  calls = [];
  nextId = 100;
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    calls.push({ url, method: String(init.method), body });
    if (url === "/api/candidates") return respond(200, { id: nextId++ });
    if (body.mainId === 409) return respond(409, { error: "Separate AOC first." });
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
      'PATCH /api/entities/7 {"attention":"watch"}',
    ]);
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

  it("separates a combined name and undoes with a combine", async () => {
    const undo = await runSteps([separateMemberStep(5, 1)]);
    await runSteps(undo);
    expect(sent()).toEqual([
      'POST /api/entities/separate {"id":5,"fromId":1,"undo":false}',
      'POST /api/entities/combine {"mainId":1,"memberIds":[5]}',
    ]);
  });

  it("combines a duplicate group with a No for each unchecked name, and keeps pairs apart", async () => {
    const undo = await runSteps([groupCombineStep(1, [2], [3])]);
    expect(undo).toHaveLength(2);
    calls = [];
    await runSteps([groupApartStep([1, 2, 3])]);
    expect(sent().map((s) => s.split(" ").slice(2).join(" "))).toEqual([
      '{"id":1,"fromId":2,"undo":false}', '{"id":1,"fromId":3,"undo":false}', '{"id":2,"fromId":3,"undo":false}',
    ]);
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
});
