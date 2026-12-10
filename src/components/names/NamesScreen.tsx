"use client";

import { useCallback, useEffect, useReducer, useRef, useState, type Dispatch, type ReactNode, type RefObject } from "react";
import type { MergeGroupData } from "@/components/entities/types";
import ErrorToast from "@/components/entities/ErrorToast";
import { useIsAdmin } from "@/components/AdminContext";
import { useMergeSuggestions } from "@/hooks/useMergeSuggestions";
import { useNameActions, useNameLists, useNameSearch } from "@/hooks/useNames";
import { nameStyles, type NameStyles } from "./styles";
import { countsOf, freshItem, groupKey, type Choice, type Item } from "./name-items";
import { INITIAL, screenReducer, visibleOf, type ScreenAction, type ScreenState, type Visible } from "./name-screen-state";
import {
  combineAction, groupApartAction, groupCombineAction, levelAction, noAction, separateAction, suggestedAction, type Action,
} from "./name-commands";
import { keyCommand, type KeyCommand } from "./name-keys";
import type { DialogState } from "./CombineDialog";
import type { AlsoCalled, Level } from "./types";
import { GroupDialog, NamesDialog } from "./CombineDialog";
import NamePanel, { type PanelHandlers } from "./NamePanel";
import { NameToast } from "./NameParts";
import { NamesContent, NamesHeader } from "./NamesLayout";

// The Entities tab (docs/entities-spec.md 5, docs/entities-mockup.html).
// The lists, the search and the duplicate groups come from the server; every
// action sends its requests, then the screen loads the lists again.

function useNamesData(admin: boolean, search: string) {
  const [version, setVersion] = useState(0);
  const reload = useCallback(() => setVersion((v) => v + 1), []);
  const lists = useNameLists(version);
  const found = useNameSearch(search, version);
  const merges = useMergeSuggestions(admin, version);
  const actions = useNameActions(reload);
  return { lists, found, merges, actions, reload };
}

export type NamesData = ReturnType<typeof useNamesData>;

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

const CLEAR: ScreenAction = { type: "clear" };
const NO_PANEL: ScreenAction = { type: "panel", item: null };
const NO_DIALOG: ScreenAction = { type: "dialog", dialog: null };

function makeCommands(data: NamesData, dispatch: Dispatch<ScreenAction>): Commands {
  function act(action: Action | null, after: ScreenAction[]) {
    if (action === null || data.actions.busy) return;
    for (const a of after) dispatch(a);
    // Detached on purpose: run() catches every error and shows it in ErrorToast.
    void data.actions.run(action.steps, action.text);
  }
  return {
    level: (items, level) => act(levelAction(items, level, new Date()), [CLEAR, NO_PANEL]),
    combineNames: (main, others) => act(combineAction(main, others), [CLEAR, NO_DIALOG, NO_PANEL, { type: "cursor", key: main.key }]),
    combineSuggested: (item) => act(suggestedAction(item), [NO_PANEL]),
    no: (item) => act(noAction(item), []),
    separate: (member, mainId) => act(separateAction(member, mainId), []),
    combineGroups: (groups, choice) => act(groupCombineAction(groups, choice), [CLEAR, NO_DIALOG]),
    apartGroups: (groups) => act(groupApartAction(groups), [CLEAR, NO_DIALOG]),
    // The toast sits above the scrim; an Undo while the dialog is open would change the names it lists.
    openDialog: (dialog) => {
      data.actions.dismissToast();
      dispatch({ type: "dialog", dialog });
    },
    undo: () => {
      dispatch(CLEAR);
      // Detached on purpose: undo() catches every error and shows it in ErrorToast.
      void data.actions.undo();
    },
  };
}

export interface ScreenContext {
  state: ScreenState;
  visible: Visible;
  dispatch: Dispatch<ScreenAction>;
  data: NamesData;
  commands: Commands;
  admin: boolean;
  searchRef: RefObject<HTMLInputElement>;
}

/** The panel's name, else the selected names, else the focused row. */
function levelTargets({ state, visible }: ScreenContext): Item[] {
  if (state.panel !== null) return [state.panel];
  if (state.selected.size > 0) return [...state.selected.values()];
  return visible.items.filter((i) => i.key === state.cursor);
}

/** The selected groups, else the focused one. */
function groupTargets({ state, visible }: ScreenContext): MergeGroupData[] {
  const picked = visible.groups.filter((g) => state.groups.has(groupKey(g)));
  if (picked.length > 0) return picked;
  return visible.groups.filter((g) => groupKey(g) === state.cursor);
}

function toggleCursor({ state, visible, dispatch }: ScreenContext): void {
  const key = state.cursor;
  if (key === null) return;
  if (visible.dup) {
    dispatch({ type: "selectGroup", key, on: !state.groups.has(key) });
    return;
  }
  const item = visible.items.find((i) => i.key === key);
  if (item !== undefined) dispatch({ type: "select", item, on: !state.selected.has(key) });
}

function combineKey(ctx: ScreenContext): void {
  if (ctx.visible.dup) {
    const groups = groupTargets(ctx);
    if (groups.length > 0) ctx.commands.combineGroups(groups, null);
    return;
  }
  if (ctx.state.selected.size >= 2) ctx.commands.openDialog({ kind: "names", items: [...ctx.state.selected.values()] });
}

function openKey({ state, visible, dispatch, commands }: ScreenContext): void {
  const group = visible.groups.find((g) => groupKey(g) === state.cursor);
  if (visible.dup && group !== undefined) commands.openDialog({ kind: "group", group });
  const item = visible.items.find((i) => i.key === state.cursor);
  if (!visible.dup && item !== undefined) dispatch({ type: "panel", item });
}

function keyHandlers(ctx: ScreenContext): Record<KeyCommand, () => void> {
  const { visible, dispatch, commands } = ctx;
  const level = (l: Level) => () => commands.level(levelTargets(ctx), l);
  return {
    next: () => dispatch({ type: "move", keys: visible.keys, step: 1 }),
    prev: () => dispatch({ type: "move", keys: visible.keys, step: -1 }),
    select: () => toggleCursor(ctx),
    combine: () => combineKey(ctx),
    apart: () => {
      const groups = groupTargets(ctx);
      if (groups.length > 0) commands.apartGroups(groups);
    },
    open: () => openKey(ctx),
    search: () => ctx.searchRef.current?.focus(),
    undo: commands.undo,
    close: () => dispatch(NO_PANEL),
    clear: () => dispatch({ type: "search", text: "" }),
    priority: level("priority"),
    watch: level("watch"),
    snooze: level("snooze"),
    ignore: level("ignore"),
  };
}

/** Keys do nothing with a modifier, in a text field, or while a dialog is open. */
function skipKey(ev: KeyboardEvent, dialogOpen: boolean): boolean {
  if (ev.defaultPrevented || ev.ctrlKey || ev.metaKey || ev.altKey || dialogOpen) return true;
  if (!(ev.target instanceof Element)) return false;
  return ev.target.matches('input[type="text"], input[type="search"], select, textarea');
}

function onScreenKey(ev: KeyboardEvent, ctx: ScreenContext): void {
  if (skipKey(ev, ctx.state.dialog !== null)) return;
  const key = ev.key.toLowerCase();
  const command = keyCommand(key, { dup: ctx.visible.dup, panel: ctx.state.panel !== null, admin: ctx.admin });
  if (command === null) return;
  // Enter on a control does what the control does.
  if (key === "enter" && ev.target instanceof Element && ev.target.closest("button, a, input") !== null) return;
  ev.preventDefault();
  keyHandlers(ctx)[command]();
}

function useDocumentKeys(handler: (ev: KeyboardEvent) => void): void {
  const ref = useRef(handler);
  useEffect(() => {
    ref.current = handler;
  });
  useEffect(() => {
    const listener = (ev: KeyboardEvent) => ref.current(ev);
    document.addEventListener("keydown", listener);
    return () => document.removeEventListener("keydown", listener);
  }, []);
}

/** The cursor follows the rows; the focused row takes keyboard focus unless
 * the panel, a dialog or the search box has it. */
function useCursor(ctx: ScreenContext): void {
  const { state, visible, dispatch } = ctx;
  const sig = visible.keys.join("\n");
  const active = state.panel === null && state.dialog === null;
  useEffect(() => {
    dispatch({ type: "keep", keys: sig.split("\n").filter((k) => k !== "") });
  }, [sig, dispatch]);
  useEffect(() => {
    if (!active || state.cursor === null) return;
    if (document.activeElement instanceof HTMLInputElement && document.activeElement.type === "search") return;
    document.querySelector<HTMLElement>(`tr[data-key="${CSS.escape(state.cursor)}"]`)?.focus();
  }, [state.cursor, active, sig]);
}

function Overlays({ ctx, s }: { ctx: ScreenContext; s: NameStyles }) {
  const { state, data, dispatch, commands, admin } = ctx;
  const cancel = () => dispatch(NO_DIALOG);
  const confirmGroup = (group: MergeGroupData, choice: Choice) => {
    if (choice.kept.length < 2) commands.apartGroups([group]);
    else commands.combineGroups([group], choice);
  };
  let panel = null;
  if (state.panel !== null) panel = freshItem(state.panel, data.lists.lists, data.found.matches);
  const dialog = state.dialog;
  const on: PanelHandlers = {
    close: () => dispatch(NO_PANEL),
    level: (item, l) => commands.level([item], l),
    separate: commands.separate,
    combineSuggested: commands.combineSuggested,
    no: commands.no,
  };
  return (
    <>
      {panel !== null && <NamePanel item={panel} admin={admin} s={s} on={on} />}
      {dialog?.kind === "names" && <NamesDialog items={dialog.items} s={s} onCancel={cancel} onConfirm={commands.combineNames} />}
      {dialog?.kind === "group" && <GroupDialog group={dialog.group} s={s} onCancel={cancel} onConfirm={(c) => confirmGroup(dialog.group, c)} />}
    </>
  );
}

export default function NamesScreen({ dark, tracked }: { dark: boolean; tracked: ReactNode }) {
  const admin = useIsAdmin();
  const s = nameStyles(dark);
  const [state, dispatch] = useReducer(screenReducer, INITIAL);
  const data = useNamesData(admin, state.search);
  const searchRef = useRef<HTMLInputElement>(null);
  const ctx: ScreenContext = {
    state, dispatch, data, admin, searchRef,
    visible: visibleOf(state, data.lists.lists, data.found.matches, data.merges.groups),
    commands: makeCommands(data, dispatch),
  };
  useCursor(ctx);
  useDocumentKeys((ev) => onScreenKey(ev, ctx));
  const { actions } = data;
  return (
    <>
      <ErrorToast messages={actions.errors} dark={dark} onDismiss={actions.dismissErrors} />
      {actions.toast !== null && (
        <NameToast text={actions.toast} canUndo={actions.canUndo} s={s} onUndo={ctx.commands.undo} onDismiss={actions.dismissToast} />
      )}
      <NamesHeader ctx={ctx} s={s} counts={countsOf(data.lists.lists, data.merges.groups.length)} />
      <NamesContent ctx={ctx} s={s} tracked={tracked} />
      <Overlays ctx={ctx} s={s} />
    </>
  );
}
