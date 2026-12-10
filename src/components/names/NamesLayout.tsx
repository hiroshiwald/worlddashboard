"use client";

import type { ReactNode } from "react";
import type { NameStyles } from "./styles";
import { groupKey, type Counts, type Item } from "./name-items";
import { emptyText } from "./name-screen-state";
import type { ListKey, Level, NamesView } from "./types";
import type { ScreenContext } from "./NamesScreen";
import NameTable, { type RowHandlers } from "./NameTable";
import GroupTable, { type GroupHandlers } from "./GroupTable";
import { LEVEL_BUTTONS } from "./NameParts";

// The sticky header (segments, search, keys line or bulk bar) and the rows
// of the Entities screen (docs/entities-mockup.html renderSegments,
// renderSelection, renderList).

const SEGMENTS: { view: ListKey | "duplicates"; label: string }[] = [
  { view: "review", label: "To review" },
  { view: "mylist", label: "My list" },
  { view: "snoozed", label: "Snoozed" },
  { view: "ignored", label: "Ignored" },
  { view: "duplicates", label: "Duplicates" },
];

const NAME_KEYS = "Keys: J and K move. X selects. Enter opens. P priority, W watch, S snooze, I ignore. C combines the selected names. Z undoes. / searches.";
const DUP_KEYS = "Keys: J and K move. X selects. C combines. N marks not the same. Enter opens the group, to uncheck a name or pick the main name. Z undoes.";
const DUP_HELP = "Each row is a set of names that may be one thing. Combine counts all their articles under the name shown first, everywhere in the app. The name shown first is the one that matches its Wikipedia page title, or else the one with the most mentions. Not the same keeps them apart, and the app does not suggest them together again.";
const COMBINE_TITLE = "Select 2 or more names to combine";
const COMBINE_BTN = "text-xs px-3 py-1.5 rounded-lg font-medium bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-40";

function Segments({ ctx, s, counts }: { ctx: ScreenContext; s: NameStyles; counts: Counts }) {
  const { state, visible, dispatch, admin } = ctx;
  const shown = SEGMENTS.filter((seg) => admin || seg.view !== "duplicates");
  return (
    <div className={s.SEG_BAR}>
      {shown.map((seg) => {
        const on = !visible.searching && state.view === seg.view;
        let label = seg.label;
        if (counts[seg.view] > 0) label = `${seg.label} (${counts[seg.view]})`;
        return (
          <button key={seg.view} type="button" aria-pressed={on} className={`${s.SEG} ${on ? s.SEG_ON : s.SEG_OFF}`}
            onClick={() => dispatch({ type: "view", view: seg.view })}>
            {label}
          </button>
        );
      })}
    </div>
  );
}

/** In the search box only Esc acts: it clears the search and leaves the box. */
function SearchBox({ ctx, s }: { ctx: ScreenContext; s: NameStyles }) {
  const { state, dispatch, searchRef } = ctx;
  return (
    <input
      ref={searchRef} type="search" placeholder="Search all names" aria-label="Search all names" className={s.SEARCH}
      value={state.search} onChange={(e) => dispatch({ type: "search", text: e.target.value })}
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.preventDefault();
        dispatch({ type: "search", text: "" });
        e.currentTarget.blur();
      }}
    />
  );
}

function BulkBar({ ctx, s, count }: { ctx: ScreenContext; s: NameStyles; count: number }) {
  const { state, visible, dispatch, commands } = ctx;
  const groups = visible.groups.filter((g) => state.groups.has(groupKey(g)));
  let need = 2;
  if (visible.dup) need = 1;
  let title: string | undefined;
  if (count < need) title = COMBINE_TITLE;
  const combine = () => {
    if (visible.dup) commands.combineGroups(groups, null);
    else commands.openDialog({ kind: "names", items: [...state.selected.values()] });
  };
  const setLevel = (level: Level) => commands.level([...state.selected.values()], level);
  return (
    <div className={s.BULK}>
      <span className={s.BULK_COUNT}>{count} selected</span>
      <button type="button" className={COMBINE_BTN} disabled={count < need} title={title} onClick={combine}>Combine</button>
      {!visible.dup && LEVEL_BUTTONS.map((b) => (
        <button key={b.level} type="button" title={b.title} className={s.BULK_BTN} onClick={() => setLevel(b.level)}>{b.label}</button>
      ))}
      {visible.dup && <button type="button" title="Keep these names apart for good" className={s.BULK_BTN} onClick={() => commands.apartGroups(groups)}>Not the same</button>}
      <button type="button" className={s.BULK_BTN} onClick={() => dispatch({ type: "clear" })}>Clear selection</button>
    </div>
  );
}

/** The keys line and the bulk bar share one slot of fixed height, so
 * ticking a row moves no row. Only an admin has keys that act. */
export function NamesHeader({ ctx, s, counts }: { ctx: ScreenContext; s: NameStyles; counts: Counts }) {
  const { state, visible, admin } = ctx;
  let count = state.selected.size;
  let keys = NAME_KEYS;
  if (visible.dup) {
    count = state.groups.size;
    keys = DUP_KEYS;
  }
  return (
    <div className={s.STICKY}>
      <div className="flex items-center justify-between gap-4 mb-3">
        <Segments ctx={ctx} s={s} counts={counts} />
        <SearchBox ctx={ctx} s={s} />
      </div>
      {admin && (
        <div className="mb-3 h-12">
          {count === 0 && <p className={`h-full flex items-center text-xs ${s.MUTED}`}>{keys}</p>}
          {count > 0 && <BulkBar ctx={ctx} s={s} count={count} />}
        </div>
      )}
    </div>
  );
}

function emptyFor({ state, visible, data }: ScreenContext): string {
  if (visible.searching) return data.found.error ?? emptyText("review", state.search);
  // Rows never shows for Tracked, so the view here is a list or Duplicates.
  if (state.view !== "duplicates") return emptyText(state.view as ListKey, "");
  if (data.merges.error !== null) return data.merges.error;
  if (data.merges.loading) return "Loading duplicates...";
  return emptyText("duplicates", "");
}

function rowHandlers({ visible, dispatch, commands }: ScreenContext): RowHandlers {
  return {
    open: (item: Item) => dispatch({ type: "panel", item }),
    level: (item, level) => {
      dispatch({ type: "cursor", key: item.key });
      commands.level([item], level);
    },
    combineSuggested: commands.combineSuggested,
    no: commands.no,
    select: (item, on) => dispatch({ type: "select", item, on }),
    selectAll: (on) => dispatch({ type: "selectAll", items: visible.items, on }),
    sort: (key) => dispatch({ type: "sort", key }),
  };
}

function groupHandlers({ visible, dispatch, commands }: ScreenContext): GroupHandlers {
  return {
    open: (group) => {
      dispatch({ type: "cursor", key: groupKey(group) });
      commands.openDialog({ kind: "group", group });
    },
    // The cursor goes to the clicked row, so the group that takes its place gets it (mockup onGroupClick).
    combine: (group) => {
      dispatch({ type: "cursor", key: groupKey(group) });
      commands.combineGroups([group], null);
    },
    apart: (group) => {
      dispatch({ type: "cursor", key: groupKey(group) });
      commands.apartGroups([group]);
    },
    select: (key, on) => dispatch({ type: "selectGroup", key, on }),
    selectAll: (on) => dispatch({ type: "selectAllGroups", keys: visible.keys, on }),
  };
}

function Rows({ ctx, s }: { ctx: ScreenContext; s: NameStyles }) {
  const { state, visible, data, admin } = ctx;
  // The first search result has not come yet.
  if (visible.searching && data.found.matches === null && data.found.error === null) return null;
  if (visible.dup && visible.groups.length > 0) {
    return <GroupTable groups={visible.groups} s={s} cursor={state.cursor} selected={state.groups} on={groupHandlers(ctx)} />;
  }
  if (!visible.dup && visible.items.length > 0) {
    const compact = visible.searching || state.view === "ignored";
    return (
      <NameTable items={visible.items} compact={compact} admin={admin} s={s} cursor={state.cursor}
        selected={state.selected} sort={state.sort} on={rowHandlers(ctx)} />
    );
  }
  return <p className={s.EMPTY}>{emptyFor(ctx)}</p>;
}

function LoadError({ s, onRetry }: { s: NameStyles; onRetry: () => void }) {
  return (
    <p className={`mb-3 text-sm ${s.WARN}`}>
      Could not load names.
      <button type="button" className={s.TEXT_BTN} onClick={onRetry}>Retry</button>
    </p>
  );
}

export function NamesContent({ ctx, s, tracked }: { ctx: ScreenContext; s: NameStyles; tracked: ReactNode }) {
  const { state, visible, data, dispatch } = ctx;
  const showView = (view: NamesView) => dispatch({ type: "view", view });
  if (data.lists.unconfigured) return <p className={`text-sm ${s.MUTED}`}>Entity management requires a configured database.</p>;
  if (!visible.searching && state.view === "tracked") return <>{tracked}</>;
  if (data.lists.lists === null && data.lists.error !== null) return <LoadError s={s} onRetry={data.reload} />;
  if (data.lists.lists === null) return <p className={`text-sm ${s.MUTED}`}>Loading names...</p>;
  return (
    <>
      {data.lists.error !== null && <LoadError s={s} onRetry={data.reload} />}
      {visible.dup && visible.groups.length > 0 && <p className={`mb-3 text-sm ${s.TEXT}`}>{DUP_HELP}</p>}
      <Rows ctx={ctx} s={s} />
      {!visible.searching && (
        <button type="button" className={`mt-4 text-sm ${s.ACCENT} hover:underline`} onClick={() => showView("tracked")}>Tracked</button>
      )}
    </>
  );
}
