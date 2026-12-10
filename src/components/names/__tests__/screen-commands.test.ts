import { describe, it, expect, vi } from "vitest";
import type { MergeGroupData } from "@/components/entities/types";
import { makeCommands, type CommandData } from "../screen-commands";
import { runSteps } from "../name-requests";
import { rowItem, type Item } from "../name-items";
import type { ScreenAction } from "../name-screen-state";
import type { Focus, NameRow } from "../types";

function item(id: number | null, extra: Partial<NameRow> = {}): Item {
  return rowItem({
    id, nameNorm: id === null ? "cand" : null, name: `N${id}`, attention: null, wikiTitle: null, mentions7: 0, mentions30: 0,
    outlets30: 0, lastMentionAt: null, headline: null, firstByOutlet: [], alsoCalled: [], snoozeAt: null, sinceSnooze: null,
    sameAs: null, ...extra,
  });
}

const SAME_AS_9 = { sameAs: { id: 9, nameNorm: null, name: "N9", shared: 2, total: 3 } };
const SAME_AS_CANDIDATE = { sameAs: { id: null, nameNorm: "reko diq", name: "Reko Diq", shared: 2, total: 3 } };
const E1: Focus = { key: "e1", name: "N1" };

function setup(actions: Partial<CommandData["actions"]> = {}) {
  const dispatched: ScreenAction[] = [];
  const data: CommandData = {
    actions: { busy: false, canUndo: true, run: vi.fn(async () => true), undo: vi.fn(async () => E1), dismissToast: vi.fn(), ...actions },
    lists: { lists: null },
  };
  const commands = makeCommands(data, (a) => dispatched.push(a));
  return { data, commands, dispatched };
}

describe("makeCommands", () => {
  it("clears the selection and the panel on a level, and keeps the first name for Undo", () => {
    const { data, commands, dispatched } = setup();
    commands.level([item(2), item(1)], "watch");
    expect(dispatched).toEqual([{ type: "clear" }, { type: "panel", item: null }]);
    expect(data.actions.run).toHaveBeenCalledWith(expect.any(Array), expect.any(String), { key: "e2", name: "N2" });
  });

  it("changes nothing on screen while busy, and still asks run, which refuses with a message", () => {
    const { data, commands, dispatched } = setup({ busy: true });
    commands.level([item(2)], "watch");
    expect(dispatched).toEqual([]);
    expect(data.actions.run).toHaveBeenCalledTimes(1);
  });

  it("sends nothing when the action has nothing to do", () => {
    const { data, commands } = setup();
    commands.level([item(2, { attention: "watch" })], "watch");
    expect(data.actions.run).not.toHaveBeenCalled();
  });

  it("closes the panel and clears the selection after a No on a candidate", () => {
    const candidate = setup();
    candidate.commands.no(item(null, SAME_AS_9));
    expect(candidate.dispatched).toEqual([{ type: "clear" }, { type: "panel", item: null }]);
    const entity = setup();
    entity.commands.no(item(2, SAME_AS_9));
    expect(entity.dispatched).toEqual([]);
  });

  it("clears the selection after a No against a candidate Same-as name, which gets a new key", () => {
    const { commands, dispatched } = setup();
    commands.no(item(2, SAME_AS_CANDIDATE));
    expect(dispatched).toEqual([{ type: "clear" }]);
  });

  it("keeps the cursor on the combined row, and wants the Same-as main once the Combine has run", async () => {
    const { data, commands, dispatched } = setup();
    commands.combineSuggested(item(2, SAME_AS_9));
    const main = { key: "e9", name: "N9" };
    expect(dispatched).toEqual([{ type: "clear" }, { type: "panel", item: null }, { type: "cursor", key: "e2" }, { type: "pending" }]);
    expect(data.actions.run).toHaveBeenCalledWith(expect.any(Array), expect.any(String), main);
    await vi.waitFor(() => expect(dispatched).toContainEqual({ type: "settled", focus: main }));
  });

  it("wants a candidate Same-as main by its name, as it is an entity after the Combine", async () => {
    const { commands, dispatched } = setup();
    commands.combineSuggested(item(2, SAME_AS_CANDIDATE));
    await vi.waitFor(() => expect(dispatched).toContainEqual({ type: "settled", focus: { key: "creko diq", name: "Reko Diq" } }));
  });

  it("wants the main of a Combine once it has run, and nothing when it failed", async () => {
    const { commands, dispatched } = setup();
    commands.combineNames(item(9), [item(2)]);
    expect(dispatched).toEqual([{ type: "clear" }, { type: "dialog", dialog: null }, { type: "panel", item: null }, { type: "pending" }]);
    await vi.waitFor(() => expect(dispatched).toContainEqual({ type: "settled", focus: { key: "e9", name: "N9" } }));
    const failed = setup({ run: vi.fn(async () => false) });
    failed.commands.combineNames(item(9), [item(2)]);
    await vi.waitFor(() => expect(failed.dispatched).toContainEqual({ type: "settled", focus: null }));
  });

  it("sets no mark for a Combine while busy", async () => {
    const { data, commands, dispatched } = setup({ busy: true, run: vi.fn(async () => false) });
    commands.combineNames(item(9), [item(2)]);
    await vi.waitFor(() => expect(data.actions.run).toHaveBeenCalled());
    await Promise.resolve();
    expect(dispatched).toEqual([]);
  });

  it("runs a Separate with the separated name as the Undo target, and the main's level for its Undo", async () => {
    const { data, commands } = setup();
    commands.separate({ id: 5, name: "N5" }, 9, "watch");
    expect(data.actions.run).toHaveBeenCalledWith(expect.any(Array), "N5 is a separate name again.", { key: "e5", name: "N5" });
    const sent: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
      sent.push(`${init.method} ${url} ${String(init.body)}`);
      const dates = { snoozeAt: null, returnedAt: null };
      let body: object = { ok: true, before: dates };
      if (url === "/api/entities/combine") body = { ok: true, previousLevel: "watch", level: "priority", previousDates: dates };
      return { ok: true, status: 200, text: async () => JSON.stringify(body) };
    }));
    try {
      const steps = vi.mocked(data.actions.run).mock.calls[0][0];
      await runSteps(await runSteps(steps));
    } finally {
      vi.unstubAllGlobals();
    }
    expect(sent.at(-1)).toBe('PATCH /api/entities/9 {"attention":"watch","snoozeAt":null,"returnedAt":null}');
  });

  it("keeps the first group for the Undo of a group action", () => {
    const member = (id: string) => ({ id, name: `N${id}`, type: "person", mentions14d: 1, status: "tracked" });
    const group: MergeGroupData = {
      canonical: { id: "5", name: "N5", type: "person", mentions14d: 1 }, members: [member("5"), member("6")],
      reason: "wiki", wikiTitle: "N5", storedAlias: null,
    };
    const { data, commands } = setup();
    commands.apartGroups([group]);
    expect(data.actions.run).toHaveBeenCalledWith(expect.any(Array), expect.any(String), { key: "g5", name: "N5" });
  });

  it("ends the Undo mark when an Undo fails", async () => {
    const failed = setup({ undo: vi.fn(async () => null) });
    failed.commands.undo();
    await vi.waitFor(() => expect(failed.dispatched).toContainEqual({ type: "settled", focus: null }));
  });

  it("clears the selection only when an Undo can run, and gives its row to the screen", async () => {
    const ready = setup();
    ready.commands.undo();
    expect(ready.dispatched).toEqual([{ type: "clear" }, { type: "pending" }]);
    await vi.waitFor(() => expect(ready.dispatched).toEqual([{ type: "clear" }, { type: "pending" }, { type: "settled", focus: E1 }]));
    for (const state of [{ canUndo: false }, { busy: true }]) {
      const idle = setup({ ...state, undo: vi.fn(async () => null) });
      idle.commands.undo();
      await vi.waitFor(() => expect(idle.data.actions.undo).toHaveBeenCalled());
      expect(idle.dispatched).toEqual([]);
    }
  });
});
