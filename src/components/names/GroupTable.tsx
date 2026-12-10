"use client";

import type { MergeGroupData } from "@/components/entities/types";
import type { NameStyles } from "./styles";
import { groupKey, groupWho, storedAliasText } from "./name-items";
import { AllBox, CheckCell, Line, onRowClick, WikiLink, type Picked } from "./NameParts";

// The Duplicates table (docs/entities-mockup.html groupRowHtml, groupHead).

export interface GroupHandlers {
  open: (group: MergeGroupData) => void;
  combine: (group: MergeGroupData) => void;
  apart: (group: MergeGroupData) => void;
  select: (key: string, on: boolean) => void;
  selectAll: (on: boolean) => void;
}

interface GroupTableProps {
  groups: MergeGroupData[];
  s: NameStyles;
  cursor: string | null;
  selected: Picked;
  on: GroupHandlers;
}

/** The main name as a button, then the other names, each with its 14-day mentions. */
function GroupNames({ group, s, onOpen }: { group: MergeGroupData; s: NameStyles; onOpen: () => void }) {
  const count = (n: number) => <span className={`${s.MUTED} tabular-nums`}> {n.toLocaleString("en-US")}</span>;
  const [main, ...others] = group.members;
  return (
    <div className="text-sm leading-6">
      <button type="button" className={s.MAIN_BTN} onClick={onOpen}>{main.name}</button>{count(main.mentions14d)}
      {others.map((m) => (
        <span key={m.id}>
          <span className={s.META}> · </span><span className={s.STRONG}>{m.name}</span>{count(m.mentions14d)}
        </span>
      ))}
    </div>
  );
}

/** Why the app suggests these names together. */
function ReasonLine({ group, s }: { group: MergeGroupData; s: NameStyles }) {
  if (group.wikiTitle === null) return <Line className={s.WARN}>{storedAliasText(group)}No shared Wikipedia page.</Line>;
  return <Line className={s.MUTED}>Same Wikipedia page: <WikiLink title={group.wikiTitle} /></Line>;
}

function GroupRow({ group, props }: { group: MergeGroupData; props: GroupTableProps }) {
  const { s, on } = props;
  const key = groupKey(group);
  const who = groupWho(group);
  let className = s.ROW;
  if (props.cursor === key) className = `${s.ROW} ${s.CURSOR}`;
  return (
    <tr data-key={key} tabIndex={-1} className={className} onClick={(e) => onRowClick(e, () => on.open(group))}>
      <CheckCell checked={props.selected.has(key)} label={`Select ${who}`} onChange={(v) => on.select(key, v)} />
      <td className={s.CELL}>
        <GroupNames group={group} s={s} onOpen={() => on.open(group)} />
        <ReasonLine group={group} s={s} />
      </td>
      <td className={s.CELL}>
        <div className="flex justify-end gap-1">
          <button type="button" title="Count these names as the name shown first" aria-label={`Combine: ${who}`} className={s.PILL} onClick={() => on.combine(group)}>Combine</button>
          <button type="button" title="Keep these names apart for good" aria-label={`Not the same: ${who}`} className={s.PILL} onClick={() => on.apart(group)}>Not the same</button>
        </div>
      </td>
    </tr>
  );
}

export default function GroupTable(props: GroupTableProps) {
  const { s } = props;
  return (
    <div className={s.CARD}>
      <div className="overflow-x-auto">
        <table className="w-full table-fixed border-collapse text-sm">
          <colgroup><col className="w-10" /><col /><col className="w-[220px]" /></colgroup>
          <thead className={s.HEAD_ROW}>
            <tr>
              <th className="pl-4 py-3 text-left">
                <AllBox keys={props.groups.map(groupKey)} selected={props.selected} label="Select all groups in this list" onChange={props.on.selectAll} />
              </th>
              <th className={s.TH}>Names, with mentions in the last 14 days</th>
              <th className={s.TH} />
            </tr>
          </thead>
          <tbody>{props.groups.map((g) => <GroupRow key={groupKey(g)} group={g} props={props} />)}</tbody>
        </table>
      </div>
    </div>
  );
}
