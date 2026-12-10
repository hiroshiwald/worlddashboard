import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { MergeGroupData } from "@/components/entities/types";
import {
  combineAction, groupApartAction, groupCombineAction, levelAction, noAction, separateAction, suggestedAction,
} from "../name-commands";
import { runSteps } from "../name-requests";
import { rowItem, type Item } from "../name-items";
import type { NameRow } from "../types";

let sent: string[] = [];
let combinedLevel: string | null = null;

beforeEach(() => {
  sent = [];
  combinedLevel = null;
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    sent.push(`${init.method} ${url} ${String(init.body)}`);
    let body = { ok: true } as unknown;
    if (url === "/api/candidates") body = { id: 100 };
    if (url === "/api/entities/combine") body = { ok: true, previousLevel: null, level: combinedLevel, previousDates: { snoozeAt: null, returnedAt: null } };
    if (init.method === "PATCH") body = { ok: true, before: { snoozeAt: null, returnedAt: null } };
    return { ok: true, status: 200, text: async () => JSON.stringify(body) };
  }));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function item(name: string, extra: Partial<NameRow> = {}): Item {
  return rowItem({
    id: 1, nameNorm: null, name, attention: null, wikiTitle: null, mentions7: 0, mentions30: 0, outlets30: 0,
    lastMentionAt: null, headline: null, firstByOutlet: [], alsoCalled: [], snoozeAt: null, sinceSnooze: null, sameAs: null,
    ...extra,
  });
}

const NOW = new Date("2026-12-10T12:00:00Z");

describe("level and name actions", () => {
  it("sets the level only on names that do not have it", async () => {
    const action = levelAction([item("A", { id: 1, attention: "watch" }), item("B", { id: 2 })], "watch", NOW);
    expect(action?.text).toBe("B: Watch. In My list.");
    await runSteps(action!.steps);
    expect(sent).toEqual(['PATCH /api/entities/2 {"attention":"watch"}']);
    expect(levelAction([item("A", { attention: "watch" })], "watch", NOW)).toBeNull();
  });

  it("combines selected names under the main name", async () => {
    const action = combineAction(item("Fed", { id: 1 }), [item("Federal Reserve", { id: 2 })]);
    expect(action.text).toBe("Combined 2 names as Fed.");
    await runSteps(action.steps);
    expect(sent).toEqual(['POST /api/entities/combine {"mainId":1,"memberIds":[2]}']);
  });

  it("combines or keeps apart a name and its same-as suggestion", async () => {
    const sameAs = { id: 9, nameNorm: null, name: "United Fidelity Bank", shared: 2, total: 2 };
    const candidate = item("United Fidelity", { id: null, nameNorm: "united fidelity", sameAs });
    expect(suggestedAction(candidate)?.text).toBe("Combined United Fidelity into United Fidelity Bank.");
    expect(noAction(candidate)?.text).toBe("United Fidelity and United Fidelity Bank stay separate.");
    await runSteps(noAction(candidate)!.steps);
    expect(sent).toEqual([
      'POST /api/candidates {"nameNorm":"united fidelity","attention":null}',
      'POST /api/entities/separate {"id":100,"fromId":9,"undo":false}',
    ]);
    expect(suggestedAction(item("X"))).toBeNull();
    expect(noAction(item("X"))).toBeNull();
  });

  it("separates a combined name", async () => {
    const action = separateAction({ id: 5, name: "Kestrel" }, 4, "watch");
    expect(action.text).toBe("Kestrel is a separate name again.");
    const undo = await runSteps(action.steps);
    expect(sent).toEqual(['POST /api/entities/separate {"id":5,"fromId":4,"undo":false}']);
    combinedLevel = "priority";
    await runSteps(undo);
    expect(sent.at(-1)).toBe('PATCH /api/entities/4 {"attention":"watch","snoozeAt":null,"returnedAt":null}');
  });
});

describe("duplicate group actions", () => {
  const group: MergeGroupData = {
    canonical: { id: "10", name: "Federal Reserve", type: "company", mentions14d: 5 },
    members: [
      { id: "10", name: "Federal Reserve", type: "company", mentions14d: 5, status: "tracked" },
      { id: "11", name: "Fed", type: "company", mentions14d: 3, status: "tracked" },
      { id: "12", name: "US Fed", type: "company", mentions14d: 1, status: "tracked" },
    ],
    reason: "wiki",
    wikiTitle: "Federal Reserve",
    storedAlias: null,
  };

  it("combines the kept names and keeps the others apart from the main", async () => {
    const action = groupCombineAction([group], { mainId: "11", kept: ["10", "11"], apart: ["12"] });
    expect(action.text).toBe("Combined 2 names as Fed. US Fed stays separate.");
    await runSteps(action.steps);
    expect(sent).toEqual([
      'POST /api/entities/combine {"mainId":11,"memberIds":[10]}',
      'POST /api/entities/separate {"id":12,"fromId":11,"undo":false}',
    ]);
  });

  it("combines each group under its first name by default", async () => {
    await runSteps(groupCombineAction([group], null).steps);
    expect(sent).toEqual(['POST /api/entities/combine {"mainId":10,"memberIds":[11,12]}']);
  });

  it("keeps every pair of a group apart", async () => {
    const action = groupApartAction([group]);
    expect(action.text).toBe("Federal Reserve, Fed and US Fed stay separate.");
    await runSteps(action.steps);
    expect(sent).toHaveLength(3);
  });
});
