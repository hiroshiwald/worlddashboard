"use client";

import type { NameStyles } from "./styles";
import type { Item, Sort } from "./name-items";
import { monD, type SortKey } from "./name-format";
import type { Level, NameRow, SearchMatch } from "./types";
import {
  AllBox, AlsoLine, CheckCell, type Picked, LevelButtons, onRowClick, PlaceLine, SnoozeLines, SuggestLine, WellKnownLine,
} from "./NameParts";

// The table of names (docs/entities-mockup.html rowHtml, fullHead and
// compactHead). Full rows show counts and a headline; compact rows, for
// Ignored and for search, show the name and its lines.

export interface RowHandlers {
  open: (item: Item) => void;
  level: (item: Item, level: Level) => void;
  combineSuggested: (item: Item) => void;
  no: (item: Item) => void;
  select: (item: Item, on: boolean) => void;
  selectAll: (on: boolean) => void;
  sort: (key: SortKey) => void;
}

interface TableProps {
  items: Item[];
  compact: boolean;
  admin: boolean;
  s: NameStyles;
  cursor: string | null;
  selected: Picked;
  sort: Sort;
  on: RowHandlers;
}

function SortTh({ k, label, sort, s, onSort }: { k: SortKey; label: string; sort: Sort; s: NameStyles; onSort: (key: SortKey) => void }) {
  let aria: "none" | "ascending" | "descending" = "none";
  let arrow = "";
  let strong = "";
  if (sort.key === k) {
    aria = "ascending";
    arrow = "▲";
    strong = ` ${s.STRONG}`;
    if (sort.desc) {
      aria = "descending";
      arrow = "▼";
    }
  }
  return (
    <th aria-sort={aria} className={s.TH_SORT}>
      <button type="button" className={`uppercase tracking-wider${strong}`} onClick={() => onSort(k)}>
        {label}<span className="inline-block w-3 text-right text-[10px]">{arrow}</span>
      </button>
    </th>
  );
}

function FullHead({ items, admin, s, selected, sort, on }: TableProps) {
  const all = <AllBox keys={items.map((i) => i.key)} selected={selected} label="Select all names in this list" onChange={on.selectAll} />;
  return (
    <>
      <colgroup>
        {admin && <col className="w-10" />}
        <col className="w-[280px]" /><col className="w-[96px]" /><col className="w-[96px]" /><col className="w-[96px]" /><col />
        {admin && <col className="w-[288px]" />}
      </colgroup>
      <thead className={s.HEAD_ROW}>
        <tr>
          {admin && <th rowSpan={2} className="pl-4 py-3 text-left">{all}</th>}
          <th rowSpan={2} className={s.TH}>Name</th>
          <th colSpan={2} className={s.TH_GROUP_C}>Mentions</th>
          <th className={s.TH_GROUP_R}>Outlets</th>
          <th rowSpan={2} className={s.TH}>Headline</th>
          {admin && <th rowSpan={2} className={s.TH} />}
        </tr>
        <tr>
          <SortTh k="m7" label="7 days" sort={sort} s={s} onSort={on.sort} />
          <SortTh k="m30" label="30 days" sort={sort} s={s} onSort={on.sort} />
          <SortTh k="outlets" label="30 days" sort={sort} s={s} onSort={on.sort} />
        </tr>
      </thead>
    </>
  );
}

function CompactHead({ items, admin, s, selected, on }: TableProps) {
  return (
    <>
      <colgroup>{admin && <col className="w-10" />}<col />{admin && <col className="w-[288px]" />}</colgroup>
      <thead className={s.HEAD_ROW}>
        <tr>
          {admin && (
            <th className="pl-4 py-3 text-left">
              <AllBox keys={items.map((i) => i.key)} selected={selected} label="Select all names in this list" onChange={on.selectAll} />
            </th>
          )}
          <th className={s.TH}>Name</th>
          {admin && <th className={s.TH} />}
        </tr>
      </thead>
    </>
  );
}

function DataCells({ row, s }: { row: NameRow; s: NameStyles }) {
  const h = row.headline;
  if (h === null) {
    const dash = `px-4 py-2.5 text-right text-sm ${s.MUTED}`;
    return <><td className={dash}>–</td><td className={dash}>–</td><td className={dash}>–</td><td className={`${s.CELL} text-sm ${s.MUTED}`}>–</td></>;
  }
  return (
    <>
      <td className={`${s.CELL} ${s.NUM}`}>{row.mentions7}</td>
      <td className={`${s.CELL} ${s.NUM}`}>{row.mentions30}</td>
      <td className={`${s.CELL} ${s.NUM}`}>{row.outlets30}</td>
      <td className={s.CELL}>
        <a href={h.link} target="_blank" rel="noopener noreferrer" className={s.LINK} title={h.text}>{h.text}</a>
        <div className={`${s.META} truncate`}>{h.outlet} · {monD(h.at)}</div>
      </td>
    </>
  );
}

function MatchLine({ match, s }: { match: SearchMatch; s: NameStyles }) {
  if (match.place === "well_known") return <WellKnownLine wikiTitle={match.wikiTitle} views={match.wikiPageviewsMonthly} s={s} />;
  return <PlaceLine place={match.place} snoozeAt={match.snoozeAt} s={s} />;
}

function NameLines({ item, admin, s, on }: { item: Item; admin: boolean; s: NameStyles; on: RowHandlers }) {
  const row = item.row;
  return (
    <>
      <AlsoLine alsoCalled={item.alsoCalled} s={s} />
      {row !== null && <SnoozeLines row={row} s={s} />}
      {row !== null && <SuggestLine row={row} s={s} admin={admin} onCombine={() => on.combineSuggested(item)} onNo={() => on.no(item)} />}
      {item.match !== null && <MatchLine match={item.match} s={s} />}
    </>
  );
}

function Row({ item, props }: { item: Item; props: TableProps }) {
  const { admin, s, on } = props;
  let className = s.ROW;
  if (props.cursor === item.key) className = `${s.ROW} ${s.CURSOR}`;
  return (
    <tr data-key={item.key} tabIndex={-1} className={className} onClick={(e) => onRowClick(e, () => on.open(item))}>
      {admin && <CheckCell checked={props.selected.has(item.key)} label={`Select ${item.target.name}`} onChange={(v) => on.select(item, v)} />}
      <td className={s.CELL}>
        <button type="button" className={s.NAME_BTN} onClick={() => on.open(item)}>{item.target.name}</button>
        <NameLines item={item} admin={admin} s={s} on={on} />
      </td>
      {!props.compact && item.row !== null && <DataCells row={item.row} s={s} />}
      {admin && (
        <td className={s.CELL}>
          <div className="flex justify-end gap-1">
            <LevelButtons level={item.target.attention} on={s.PILL_ON} off={s.PILL} onSet={(level) => on.level(item, level)} />
          </div>
        </td>
      )}
    </tr>
  );
}

export default function NameTable(props: TableProps) {
  let head = <FullHead {...props} />;
  let width = " min-w-[1100px]";
  if (props.compact) {
    head = <CompactHead {...props} />;
    width = "";
  }
  return (
    <div className={props.s.CARD}>
      <div className="overflow-x-auto">
        <table className={`w-full${width} table-fixed border-collapse text-sm`}>
          {head}
          <tbody>{props.items.map((item) => <Row key={item.key} item={item} props={props} />)}</tbody>
        </table>
      </div>
    </div>
  );
}
