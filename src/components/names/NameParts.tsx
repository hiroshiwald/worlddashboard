"use client";

import { useEffect, useRef, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import type { NameStyles } from "./styles";
import type { AlsoCalled, Level, NameRow, Place } from "./types";
import { byName, monD, plural, RETURN_OUTLETS, snoozeUntil, wikiUrl } from "./name-format";

// The small pieces every table and the panel share (mockup control, line,
// alsoLine, backLine, suggestLine, snoozeLine, placeLine, hiddenLine).

export const LEVEL_BUTTONS: { level: Level; label: string; title: string }[] = [
  { level: "priority", label: "Priority", title: "Top of My list" },
  { level: "watch", label: "Watch", title: "Add to My list" },
  { level: "snooze", label: "Snooze", title: "Hide for 7 days, or until 3 new outlets name it" },
  { level: "ignore", label: "Ignore", title: "Hide for good" },
];

/** The four level buttons. The current level is pressed and disabled. */
export function LevelButtons({ level, on, off, onSet }: { level: Level | null; on: string; off: string; onSet: (level: Level) => void }) {
  return (
    <>
      {LEVEL_BUTTONS.map((b) => (
        <button
          key={b.level} type="button" data-level={b.level} title={b.title} aria-pressed={b.level === level}
          disabled={b.level === level} className={b.level === level ? on : off}
          onClick={(e) => {
            e.stopPropagation();
            onSet(b.level);
          }}
        >
          {b.label}
        </button>
      ))}
    </>
  );
}

export function Line({ className, children }: { className: string; children: ReactNode }) {
  return <p className={`mt-0.5 text-xs ${className}`}>{children}</p>;
}

export function AlsoLine({ alsoCalled, s }: { alsoCalled: AlsoCalled[]; s: NameStyles }) {
  if (alsoCalled.length === 0) return null;
  const names = alsoCalled.map((a) => a.name).sort(byName);
  return <Line className={s.MUTED}>Also called {names.join(", ")}</Line>;
}

function sinceText(since: { mentions: number; newOutlets: number }): string {
  return `${plural(since.mentions, "mention")}, ${plural(since.newOutlets, "new outlet")}.`;
}

export function snoozeText(snoozeAt: string): string {
  return `Snoozed until ${monD(snoozeUntil(snoozeAt))}, or until ${RETURN_OUTLETS} new outlets name it.`;
}

/** "Back from snooze" in To review, or the snooze line of a snoozed name. */
export function SnoozeLines({ row, s }: { row: NameRow; s: NameStyles }) {
  if (row.sinceSnooze === null || row.snoozeAt === null) return null;
  if (row.attention === "snooze") {
    return <Line className={s.MUTED}>{`${snoozeText(row.snoozeAt)} Since the snooze on ${monD(row.snoozeAt)}: ${sinceText(row.sinceSnooze)}`}</Line>;
  }
  return <Line className={s.ACCENT}>{`Back from snooze. Since ${monD(row.snoozeAt)}: ${sinceText(row.sinceSnooze)}`}</Line>;
}

/** "Same as X? Named together in S of T articles." with Combine and No for an admin. */
export function SuggestLine({ row, s, admin, onCombine, onNo }: {
  row: NameRow; s: NameStyles; admin: boolean; onCombine: () => void; onNo: () => void;
}) {
  if (row.sameAs === null) return null;
  return (
    <Line className={s.TEXT}>
      {`Same as ${row.sameAs.name}? Named together in ${row.sameAs.shared} of ${plural(row.sameAs.total, "article")}.`}
      {admin && (
        <>
          <button type="button" className={s.TEXT_BTN} onClick={(e) => { e.stopPropagation(); onCombine(); }}>Combine</button>
          <button type="button" className={s.TEXT_BTN} onClick={(e) => { e.stopPropagation(); onNo(); }}>No</button>
        </>
      )}
    </Line>
  );
}

export function WikiLink({ title }: { title: string }) {
  return (
    <a href={wikiUrl(title)} target="_blank" rel="noopener noreferrer" className="text-blue-600 hover:underline" onClick={(e) => e.stopPropagation()}>
      {title}
    </a>
  );
}

/** A famous name in no list: why it is not in To review. */
export function WellKnownLine({ wikiTitle, views, s }: { wikiTitle: string | null; views: number | null; s: NameStyles }) {
  if (wikiTitle === null) return <Line className={s.MUTED}>Well known, so not in To review.</Line>;
  return (
    <Line className={s.MUTED}>
      Well known, so not in To review: <WikiLink title={wikiTitle} /> has {(views ?? 0).toLocaleString("en-US")} Wikipedia views a month.
    </Line>
  );
}

/** Where a search match is. */
export function PlaceLine({ place, snoozeAt, s }: { place: Place; snoozeAt: string | null; s: NameStyles }) {
  if (place === "review") return <Line className={s.MUTED}>In To review</Line>;
  if (place === "mylist") return <Line className={s.MUTED}>In My list</Line>;
  if (place === "snoozed" && snoozeAt !== null) return <Line className={s.MUTED}>{snoozeText(snoozeAt)}</Line>;
  if (place === "ignored") return <Line className={s.MUTED}>Ignored</Line>;
  if (place === "unlisted") return <Line className={s.MUTED}>In no list yet</Line>;
  return null;
}

/** A selection: a set of keys, or a map by key. */
export interface Picked {
  has: (key: string) => boolean;
}

/** A row click opens the row, unless it lands on a control or a link. */
export function onRowClick(ev: MouseEvent<HTMLElement>, open: () => void): void {
  if (ev.target instanceof Element && ev.target.closest("button, a, input") !== null) return;
  open();
}

/** A click beside the checkbox does nothing. */
export function CheckCell({ checked, label, onChange }: { checked: boolean; label: string; onChange: (on: boolean) => void }) {
  return (
    <td className="pl-4 py-2.5" onClick={(e) => e.stopPropagation()}>
      <input type="checkbox" checked={checked} aria-label={label} onChange={(e) => onChange(e.target.checked)} />
    </td>
  );
}

/** The header checkbox: checked when every row is, mixed when some are. */
export function AllBox({ keys, selected, label, onChange }: {
  keys: string[]; selected: Picked; label: string; onChange: (on: boolean) => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const on = keys.filter((key) => selected.has(key)).length;
  useEffect(() => {
    if (ref.current !== null) ref.current.indeterminate = on > 0 && on < keys.length;
  }, [on, keys.length]);
  return <input ref={ref} type="checkbox" checked={on > 0 && on === keys.length} aria-label={label} onChange={(e) => onChange(e.target.checked)} />;
}

/** Tab and Shift+Tab cycle inside an open dialog or panel. */
export function trapTab(ev: KeyboardEvent<HTMLElement>): void {
  if (ev.key !== "Tab") return;
  const items = [...ev.currentTarget.querySelectorAll<HTMLElement>(
    'a[href], button:not([disabled]), input[type="checkbox"]:not([disabled]), input[type="radio"]:checked',
  )];
  if (items.length === 0) return;
  const first = items[0];
  const last = items[items.length - 1];
  if (ev.shiftKey && document.activeElement === first) last.focus();
  else if (!ev.shiftKey && document.activeElement === last) first.focus();
  else return;
  ev.preventDefault();
}

const TOAST_MS = 8000;

/** The toast after an action, with Undo, for 8 seconds. */
export function NameToast({ text, canUndo, s, onUndo, onDismiss }: {
  text: string; canUndo: boolean; s: NameStyles; onUndo: () => void; onDismiss: () => void;
}) {
  useEffect(() => {
    const timer = setTimeout(onDismiss, TOAST_MS);
    return () => clearTimeout(timer);
  }, [text, onDismiss]);
  return (
    <div role="status" className="fixed bottom-20 left-1/2 -translate-x-1/2 z-[60] w-full max-w-sm px-4 sm:px-0">
      <div className={s.TOAST}>
        <div className="flex items-start justify-between gap-3">
          <p className="text-sm">{text}</p>
          <div className="flex items-center gap-2 shrink-0">
            {canUndo && <button type="button" className="text-xs font-semibold underline hover:no-underline" onClick={onUndo}>Undo</button>}
            <button type="button" aria-label="Dismiss" className="text-xs opacity-70 hover:opacity-100" onClick={onDismiss}>✕</button>
          </div>
        </div>
      </div>
    </div>
  );
}
