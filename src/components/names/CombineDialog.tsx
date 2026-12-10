"use client";

import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import type { MergeGroupData } from "@/components/entities/types";
import type { NameStyles } from "./styles";
import type { Choice, Item } from "./name-items";
import { byName, defaultMain } from "./name-format";
import { trapTab } from "./NameParts";

// The Combine dialog of selected names, and the dialog of one duplicate
// group (docs/entities-mockup.html openDialog, openGroupDialog).

export type DialogState = { kind: "names"; items: Item[] } | { kind: "group"; group: MergeGroupData };

const NAMES_TEXT = "Pick the name to show. Articles that name any of these will count for it, from now on and for the last 30 days. The combined name keeps the highest level among these names. You can separate a name again in its panel.";
const GROUP_TITLE = "Which of these names are the same thing?";
const GROUP_TEXT = "Uncheck a name that is not the same thing. It stays apart, and the app does not suggest it with these names again. The checked names count as the main name, everywhere in the app.";

interface FrameProps {
  title: string;
  text: string;
  okText: string;
  s: NameStyles;
  onOk: () => void;
  onCancel: () => void;
  children: ReactNode;
}

/** Enter confirms, unless it is on a button. Esc cancels. */
function DialogFrame({ title, text, okText, s, onOk, onCancel, children }: FrameProps) {
  const okRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    okRef.current?.focus();
  }, []);
  function onKeyDown(ev: KeyboardEvent<HTMLDivElement>) {
    trapTab(ev);
    if (ev.defaultPrevented) return;
    if (ev.key === "Escape") onCancel();
    else if (ev.key === "Enter" && ev.target instanceof Element && ev.target.closest("button") === null) onOk();
    else return;
    ev.preventDefault();
  }
  return (
    <div role="dialog" aria-modal="true" aria-labelledby="combine-title" className="fixed inset-0 z-50 flex items-center justify-center" onKeyDown={onKeyDown}>
      <div className="absolute inset-0 bg-black/40" onClick={onCancel} />
      <div className={s.DIALOG}>
        <h2 id="combine-title" className={`text-lg font-bold ${s.STRONG}`}>{title}</h2>
        <p className={`mt-2 text-sm ${s.TEXT}`}>{text}</p>
        <div className="mt-4 space-y-2">{children}</div>
        <div className="mt-5 flex gap-2">
          <button ref={okRef} type="button" className={s.PRIMARY} onClick={onOk}>{okText}</button>
          <button type="button" className={s.BTN} onClick={onCancel}>Cancel</button>
        </div>
      </div>
    </div>
  );
}

function mainKeyOf(items: Item[]): string {
  return defaultMain(items.map((i) => ({ key: i.key, name: i.target.name, wikiTitle: i.wikiTitle, mentions30: i.mentions30 }))).key;
}

export function NamesDialog({ items, s, onCancel, onConfirm }: {
  items: Item[]; s: NameStyles; onCancel: () => void; onConfirm: (main: Item, others: Item[]) => void;
}) {
  const [mainKey, setMainKey] = useState(() => mainKeyOf(items));
  const sorted = [...items].sort((a, b) => byName(a.target.name, b.target.name));
  function confirm() {
    const main = items.find((i) => i.key === mainKey);
    if (main === undefined) throw new Error("The main name is not in the dialog");
    onConfirm(main, items.filter((i) => i.key !== mainKey));
  }
  return (
    <DialogFrame title={`Combine ${items.length} names`} text={NAMES_TEXT} okText="Combine" s={s} onOk={confirm} onCancel={onCancel}>
      {sorted.map((i) => (
        <label key={i.key} className={`flex items-center gap-2 text-sm ${s.STRONG}`}>
          <input type="radio" name="main" value={i.key} checked={i.key === mainKey} onChange={() => setMainKey(i.key)} />
          {i.target.name}
        </label>
      ))}
    </DialogFrame>
  );
}

/** Each name has a checkbox to keep it and a radio to make it the main
 * name. The main name is always kept. */
export function GroupDialog({ group, s, onCancel, onConfirm }: {
  group: MergeGroupData; s: NameStyles; onCancel: () => void; onConfirm: (choice: Choice) => void;
}) {
  const [mainId, setMainId] = useState(group.members[0].id);
  const [kept, setKept] = useState<ReadonlySet<string>>(() => new Set(group.members.map((m) => m.id)));
  function setKeep(id: string, on: boolean) {
    const next = new Set(kept);
    if (on) next.add(id);
    else next.delete(id);
    setKept(next);
  }
  function pickMain(id: string) {
    setMainId(id);
    setKeep(id, true);
  }
  let okText = "Not the same";
  if (kept.size >= 2) okText = `Combine ${kept.size} names`;
  const confirm = () => onConfirm({
    mainId,
    kept: group.members.filter((m) => kept.has(m.id)).map((m) => m.id),
    apart: group.members.filter((m) => !kept.has(m.id)).map((m) => m.id),
  });
  return (
    <DialogFrame title={GROUP_TITLE} text={GROUP_TEXT} okText={okText} s={s} onOk={confirm} onCancel={onCancel}>
      {group.members.map((m) => (
        <div key={m.id} className="flex items-center gap-3 text-sm">
          <label className={`flex items-center gap-2 ${s.STRONG}`}>
            <input type="checkbox" checked={kept.has(m.id)} disabled={m.id === mainId} onChange={(e) => setKeep(m.id, e.target.checked)} />
            {m.name} <span className={`${s.MUTED} tabular-nums`}>{m.mentions14d.toLocaleString("en-US")}</span>
          </label>
          <label className={`ml-auto flex items-center gap-1.5 text-xs ${s.MUTED}`}>
            <input type="radio" name="main" value={m.id} checked={m.id === mainId} onChange={() => pickMain(m.id)} /> Main name
          </label>
        </div>
      ))}
    </DialogFrame>
  );
}
