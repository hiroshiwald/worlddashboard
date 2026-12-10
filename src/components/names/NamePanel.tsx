"use client";

import { useEffect, useRef } from "react";
import type { NameStyles } from "./styles";
import type { Item } from "./name-items";
import { byName, monD, plural } from "./name-format";
import type { AlsoCalled, Level, NameRow } from "./types";
import { AlsoLine, LevelButtons, SnoozeLines, SuggestLine, trapTab, WellKnownLine } from "./NameParts";

// The panel of one name (docs/entities-mockup.html renderPanel). An Ignored
// row or a search match shows no mention sentence or outlet list (spec 5.12).

export interface PanelHandlers {
  close: () => void;
  level: (item: Item, level: Level) => void;
  separate: (member: AlsoCalled, mainId: number, mainLevel: Level | null) => void;
  combineSuggested: (item: Item) => void;
  no: (item: Item) => void;
}

interface PanelProps {
  item: Item;
  admin: boolean;
  s: NameStyles;
  on: PanelHandlers;
}

function AlsoSection({ item, admin, s, on }: PanelProps) {
  if (item.alsoCalled.length === 0 || item.target.id === null) return null;
  const mainId = item.target.id;
  const members = [...item.alsoCalled].sort((a, b) => byName(a.name, b.name));
  return (
    <section className="mt-5">
      <h3 className={s.H3}>Also called</h3>
      <ul className="space-y-1.5">
        {members.map((m) => (
          <li key={m.id} className={`text-sm ${s.STRONG}`}>
            {m.name}
            {admin && <button type="button" className={`ml-2 text-xs ${s.ACCENT} hover:underline`} onClick={() => on.separate(m, mainId, item.target.attention)}>Separate</button>}
          </li>
        ))}
      </ul>
    </section>
  );
}

function mentionSentence(row: NameRow): string {
  // firstByOutlet is oldest first, so its first entry is the first mention.
  if (row.mentions30 === 0 || row.firstByOutlet.length === 0) return "No mentions in the last 30 days.";
  return `${plural(row.mentions30, "mention")} from ${plural(row.outlets30, "outlet")} since ${monD(row.firstByOutlet[0].at)}.`;
}

function OutletList({ row, s }: { row: NameRow; s: NameStyles }) {
  if (row.firstByOutlet.length === 0) return null;
  return (
    <section className="mt-5">
      <h3 className={s.H3}>First article from each outlet</h3>
      <ul className="space-y-2.5">
        {row.firstByOutlet.map((o) => (
          <li key={o.outlet}>
            <p className={s.META}>{monD(o.at)} · {o.outlet} · {plural(o.count, "mention")}</p>
            <a href={o.link} target="_blank" rel="noopener noreferrer" className={s.ART_LINK}>{o.text}</a>
          </li>
        ))}
      </ul>
    </section>
  );
}

function PanelBody(props: PanelProps) {
  const { item, admin, s, on } = props;
  const row = item.row;
  const match = item.match;
  return (
    <>
      <h2 className={`mb-1 pr-6 text-lg font-bold ${s.STRONG}`}>{item.target.name}</h2>
      <AlsoLine alsoCalled={item.alsoCalled} s={s} />
      {row !== null && <SnoozeLines row={row} s={s} />}
      {row !== null && <SuggestLine row={row} s={s} admin={admin} onCombine={() => on.combineSuggested(item)} onNo={() => on.no(item)} />}
      {match !== null && match.place === "well_known" && <WellKnownLine wikiTitle={match.wikiTitle} views={match.wikiPageviewsMonthly} s={s} />}
      {row !== null && <p className={`mt-1 mb-4 text-sm ${s.TEXT}`}>{mentionSentence(row)}</p>}
      <AlsoSection {...props} />
      {row !== null && <OutletList row={row} s={s} />}
    </>
  );
}

export default function NamePanel(props: PanelProps) {
  const { item, admin, s, on } = props;
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    closeRef.current?.focus();
  }, [item.key]);
  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div className="absolute inset-0 bg-black/40" onClick={on.close} />
      <div role="dialog" aria-modal="true" aria-label="Name details" className={s.PANEL} onKeyDown={trapTab}>
        <button ref={closeRef} type="button" aria-label="Close" className={`absolute top-4 right-4 text-sm ${s.META} hover:opacity-70`} onClick={on.close}>✕</button>
        <PanelBody {...props} />
        {admin && (
          <div className={s.FOOTER}>
            <div className="flex gap-2">
              <LevelButtons level={item.target.attention} on={s.PRIMARY} off={s.BTN} onSet={(level) => on.level(item, level)} />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
