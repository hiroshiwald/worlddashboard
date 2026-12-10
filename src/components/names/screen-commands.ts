import type { Dispatch } from "react";
import type { MergeGroupData } from "@/components/entities/types";
import type { NameActions } from "@/hooks/useNames";
import type { DialogState } from "./CombineDialog";
import { groupKey, listedItem, type Choice, type Item } from "./name-items";
import type { ScreenAction } from "./name-screen-state";
import {
  combineAction, groupApartAction, groupCombineAction, levelAction, noAction, separateAction, suggestedAction, type Action,
} from "./name-commands";
import { nameKey, type AlsoCalled, type Level, type NameLists } from "./types";

// What each command of the Entities screen sends, and what it changes on
// screen (docs/entities-mockup.html: the selection, panel, dialog and cursor).

export interface Commands {
  level: (items: Item[], level: Level) => void;
  combineNames: (main: Item, others: Item[]) => void;
  combineSuggested: (item: Item) => void;
  no: (item: Item) => void;
  separate: (member: AlsoCalled, mainId: number) => void;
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
export const NO_PANEL: ScreenAction = { type: "panel", item: null };
export const NO_DIALOG: ScreenAction = { type: "dialog", dialog: null };

// A No on a candidate makes it an entity with a new key, so the panel and
// the selection would hold a name that no longer exists.
function afterNo(item: Item): ScreenAction[] {
  if (item.target.id === null) return [CLEAR, NO_PANEL];
  return [];
}

// The key of the main name on an item's "Same as" line; the item's own key when it has none.
function sameAsKey(item: Item): string {
  const sameAs = item.row?.sameAs ?? null;
  if (sameAs === null) return item.key;
  return nameKey(sameAs);
}

// After a Combine the cursor goes to the main name when it shows (mockup
// combine()). Else it goes to `fallback`, so the row that takes its place gets it.
function cursorOnMain(main: string, keys: readonly string[], fallback: string | null): ScreenAction[] {
  if (keys.includes(main)) return [{ type: "cursor", key: main }];
  if (fallback === null) return [];
  return [{ type: "cursor", key: fallback }];
}

function firstKey(items: Item[]): string {
  if (items.length === 0) return "";
  return items[0].key;
}

// The Combine dialog ranks names by their 30-day count (spec 5.11), which a
// name selected from search carries only in its list row.
function withListedItems(dialog: DialogState, lists: NameLists | null): DialogState {
  if (dialog.kind !== "names") return dialog;
  return { kind: "names", items: dialog.items.map((i) => listedItem(i, lists)) };
}

/** `keys`: the row keys on screen now. */
export function makeCommands(data: CommandData, dispatch: Dispatch<ScreenAction>, keys: readonly string[]): Commands {
  const { actions } = data;
  /** `key`: the row the cursor goes back to after an Undo (mockup save(ids)). */
  function act(action: Action | null, after: ScreenAction[], key: string) {
    if (action === null) return;
    if (!actions.busy) for (const a of after) dispatch(a);
    // Detached on purpose: run() catches every error and shows it in ErrorToast,
    // and refuses with a message while another action runs.
    void actions.run(action.steps, action.text, key);
  }
  return {
    level: (items, level) => act(levelAction(items, level, new Date()), [CLEAR, NO_PANEL], firstKey(items)),
    combineNames: (main, others) =>
      act(combineAction(main, others), [CLEAR, NO_DIALOG, NO_PANEL, ...cursorOnMain(main.key, keys, null)], main.key),
    combineSuggested: (item) => {
      const main = sameAsKey(item);
      act(suggestedAction(item), [CLEAR, NO_PANEL, ...cursorOnMain(main, keys, item.key)], main);
    },
    no: (item) => act(noAction(item), afterNo(item), item.key),
    separate: (member, mainId) => act(separateAction(member, mainId), [], nameKey({ id: member.id, nameNorm: null })),
    combineGroups: (groups, choice) => act(groupCombineAction(groups, choice), [CLEAR, NO_DIALOG], groupKey(groups[0])),
    apartGroups: (groups) => act(groupApartAction(groups), [CLEAR, NO_DIALOG], groupKey(groups[0])),
    // The toast sits above the scrim; an Undo while the dialog is open would change the names it lists.
    openDialog: (dialog) => {
      actions.dismissToast();
      dispatch({ type: "dialog", dialog: withListedItems(dialog, data.lists.lists) });
    },
    undo: () => {
      // As in the mockup, the selection stays when there is nothing to undo.
      if (actions.canUndo && !actions.busy) dispatch(CLEAR);
      // Detached on purpose: undo() catches every error, shows it in ErrorToast and resolves to null.
      void actions.undo().then((key) => {
        if (key !== null) dispatch({ type: "undone", key });
      });
    },
  };
}
