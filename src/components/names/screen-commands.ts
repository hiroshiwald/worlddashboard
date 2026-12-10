import type { Dispatch } from "react";
import type { MergeGroupData } from "@/components/entities/types";
import type { NameActions } from "@/hooks/useNames";
import type { DialogState } from "./CombineDialog";
import { groupKey, listedItem, type Choice, type Item } from "./name-items";
import type { ScreenAction } from "./name-screen-state";
import {
  combineAction, groupApartAction, groupCombineAction, levelAction, noAction, separateAction, suggestedAction, type Action,
} from "./name-commands";
import { nameKey, type AlsoCalled, type Focus, type Level, type NameLists } from "./types";

// What each command of the Entities screen sends, and what it changes on
// screen (docs/entities-mockup.html: the selection, panel, dialog and cursor).

export interface Commands {
  level: (items: Item[], level: Level) => void;
  combineNames: (main: Item, others: Item[]) => void;
  combineSuggested: (item: Item) => void;
  no: (item: Item) => void;
  separate: (member: AlsoCalled, mainId: number, mainLevel: Level | null) => void;
  combineGroups: (groups: MergeGroupData[], choice: Choice | null) => void;
  apartGroups: (groups: MergeGroupData[]) => void;
  openDialog: (dialog: DialogState) => void;
  undo: () => void;
}

/** The parts of the screen's data that the commands use. */
export interface CommandData {
  actions: Pick<NameActions, "busy" | "canUndo" | "run" | "undo" | "dismissToast">;
  lists: { lists: NameLists | null };
}

const CLEAR: ScreenAction = { type: "clear" };
const PENDING: ScreenAction = { type: "pending" };
export const NO_PANEL: ScreenAction = { type: "panel", item: null };
export const NO_DIALOG: ScreenAction = { type: "dialog", dialog: null };

// A No on a candidate makes it an entity with a new key, so the panel and
// the selection would hold a name that no longer exists. A No against a
// candidate "Same as" name does the same to that name.
function afterNo(item: Item): ScreenAction[] {
  if (item.target.id === null) return [CLEAR, NO_PANEL];
  const sameAs = item.row?.sameAs ?? null;
  if (sameAs !== null && sameAs.id === null) return [CLEAR];
  return [];
}

function itemFocus(item: Item): Focus {
  return { key: item.key, name: item.target.name };
}

function groupFocus(group: MergeGroupData): Focus {
  return { key: groupKey(group), name: group.canonical.name };
}

// The main name on an item's "Same as" line; the item itself when it has none.
function sameAsFocus(item: Item): Focus {
  const sameAs = item.row?.sameAs ?? null;
  if (sameAs === null) return itemFocus(item);
  return { key: nameKey(sameAs), name: sameAs.name };
}

// The Combine dialog ranks names by their 30-day count (spec 5.11), which a
// name selected from search carries only in its list row.
function withListedItems(dialog: DialogState, lists: NameLists | null): DialogState {
  if (dialog.kind !== "names") return dialog;
  return { kind: "names", items: dialog.items.map((i) => listedItem(i, lists)) };
}

export function makeCommands(data: CommandData, dispatch: Dispatch<ScreenAction>): Commands {
  const { actions } = data;
  /** `focus`: the row the cursor goes back to after an Undo (mockup save(ids)).
   * `wanted`: the row that gets the cursor at the reload after the requests
   * (mockup combine() puts it on the main). */
  function act(action: Action | null, after: ScreenAction[], focus: () => Focus, wanted: Focus | null = null) {
    if (action === null) return;
    const marked = !actions.busy && wanted !== null;
    if (!actions.busy) for (const a of after) dispatch(a);
    if (marked) dispatch(PENDING);
    // Detached on purpose: run() catches every error and shows it in ErrorToast,
    // and refuses with a message while another action runs.
    void actions.run(action.steps, action.text, focus()).then((done) => {
      if (marked) dispatch({ type: "settled", focus: done ? wanted : null });
    });
  }
  return {
    level: (items, level) => act(levelAction(items, level, new Date()), [CLEAR, NO_PANEL], () => itemFocus(items[0])),
    combineNames: (main, others) =>
      act(combineAction(main, others), [CLEAR, NO_DIALOG, NO_PANEL], () => itemFocus(main), itemFocus(main)),
    // The cursor stays on the item until the reload, so the row that takes its
    // place gets it when the main name does not show.
    combineSuggested: (item) => {
      const main = sameAsFocus(item);
      act(suggestedAction(item), [CLEAR, NO_PANEL, { type: "cursor", key: item.key }], () => main, main);
    },
    no: (item) => act(noAction(item), afterNo(item), () => itemFocus(item)),
    separate: (member, mainId, mainLevel) =>
      act(separateAction(member, mainId, mainLevel), [], () => ({ key: nameKey({ id: member.id, nameNorm: null }), name: member.name })),
    combineGroups: (groups, choice) => act(groupCombineAction(groups, choice), [CLEAR, NO_DIALOG], () => groupFocus(groups[0])),
    apartGroups: (groups) => act(groupApartAction(groups), [CLEAR, NO_DIALOG], () => groupFocus(groups[0])),
    // The toast sits above the scrim; an Undo while the dialog is open would change the names it lists.
    openDialog: (dialog) => {
      actions.dismissToast();
      dispatch({ type: "dialog", dialog: withListedItems(dialog, data.lists.lists) });
    },
    undo: () => undoLast(actions, dispatch),
  };
}

// As in the mockup, the selection stays when there is nothing to undo.
// The pending mark makes the Undo this screen's; a cursor move while it runs drops the mark.
function undoLast(actions: CommandData["actions"], dispatch: Dispatch<ScreenAction>): void {
  const runs = actions.canUndo && !actions.busy;
  if (runs) {
    dispatch(CLEAR);
    dispatch(PENDING);
  }
  // Detached on purpose: undo() catches every error, shows it in ErrorToast and resolves to null.
  void actions.undo().then((focus) => {
    if (runs) dispatch({ type: "settled", focus });
  });
}
