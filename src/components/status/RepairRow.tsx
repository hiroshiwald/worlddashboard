"use client";

import type { FeedStatus } from "@/lib/server/feed-status";
import type { FeedCandidate } from "@/lib/server/feed-repair";
import type { RepairNotice, RepairRequest } from "@/hooks/useFeedRepair";
import { METHOD_LABEL, ageLabel, searchLine, waitsForApprovedAddress } from "./status-logic";

// The admin's repair line under a broken, silent, kept, turned-off or
// replaced feed. A new address is used only after the admin approves it.

export interface RepairRowProps {
  feed: FeedStatus;
  now: string;
  dark: boolean;
  /** True while any repair action runs: one action at a time. */
  busy: boolean;
  notice: RepairNotice | null;
  onAction: (req: RepairRequest) => void;
}

interface ActionButton {
  label: string;
  req: RepairRequest;
  primary?: boolean;
}

function Offer({ candidate: c, searchedAt, now }: { candidate: FeedCandidate; searchedAt: string | null; now: string }) {
  let found = "Found a working address:";
  if (searchedAt !== null) found = `Found a working address ${ageLabel(searchedAt, now)}:`;
  return (
    <>
      <p>
        {found}{" "}
        <a href={c.url} target="_blank" rel="noopener noreferrer" className="break-all font-medium underline">{c.url}</a>
      </p>
      <p>
        {c.itemsIn7d} articles in 7 days, newest {ageLabel(c.newestItemAt, now)}. Found in {METHOD_LABEL[c.method]}.
      </p>
      {c.titles.length > 0 && <p>Latest: {c.titles.map((t) => `“${t}”`).join(" · ")}</p>}
    </>
  );
}

function Summary({ feed, now }: { feed: FeedStatus; now: string }) {
  if (feed.state === "off") return <p>Turned off. The collection does not fetch this feed.</p>;
  if (feed.hold === "kept") return <p>Kept as it is. The daily search skips this feed.</p>;
  if (waitsForApprovedAddress(feed)) return <p>New address approved: {feed.url}. The next collection run checks it.</p>;
  if (feed.candidate !== null) return <Offer candidate={feed.candidate} searchedAt={feed.searchedAt} now={now} />;
  if (feed.state !== "broken" && feed.state !== "silent" && feed.approvedAt !== null) {
    return <p>Uses the address approved {ageLabel(feed.approvedAt, now)}: {feed.url}</p>;
  }
  return <p>{searchLine(feed, now)}</p>;
}

/** Pure. The buttons for the feed, in order. A feed on an approved address
 * can always go back to its address in sources-data.json. */
export function repairActions(feed: FeedStatus): ActionButton[] {
  const actions = holdActions(feed);
  if (feed.replaced) actions.push({ label: "Use the original address", req: { action: "restore", source: feed.name } });
  return actions;
}

function holdActions(feed: FeedStatus): ActionButton[] {
  const source = feed.name;
  if (feed.state === "off") return [{ label: "Turn on", req: { action: "resume", source } }];
  if (feed.hold === "kept") return [{ label: "Undo keep", req: { action: "resume", source } }];
  if (feed.state !== "broken" && feed.state !== "silent") return [];
  const holds: ActionButton[] = [
    { label: "Keep as it is", req: { action: "keep", source } },
    { label: "Turn off", req: { action: "off", source } },
  ];
  if (feed.candidate === null || waitsForApprovedAddress(feed)) return holds;
  const url = feed.candidate.url;
  return [
    { label: "Use this address", req: { action: "approve", source, url }, primary: true },
    { label: "Not this one", req: { action: "reject", source, url } },
    ...holds,
  ];
}

export default function RepairRow({ feed, now, dark, busy, notice, onAction }: RepairRowProps) {
  const box = dark ? "border-slate-700 bg-slate-800/50 text-slate-300" : "border-gray-200 bg-gray-50 text-gray-700";
  const idle = dark ? "border-slate-600 hover:bg-slate-700" : "border-gray-300 bg-white hover:bg-gray-100";
  return (
    <tr className={dark ? "border-b border-slate-800" : "border-b border-gray-100"}>
      <td colSpan={7} className="px-3 pb-3 pt-0">
        <div className={`space-y-1 rounded-md border px-3 py-2 text-xs ${box}`}>
          <Summary feed={feed} now={now} />
          <div className="flex flex-wrap gap-2 pt-1">
            {repairActions(feed).map((b) => (
              <button key={b.label} type="button" disabled={busy} onClick={() => onAction(b.req)}
                className={`rounded-md border px-2.5 py-1 disabled:opacity-50 ${b.primary ? "border-blue-600 bg-blue-600 text-white" : idle}`}>
                {b.label}
              </button>
            ))}
          </div>
          {notice !== null && notice.error && <p role="alert" className={dark ? "text-red-300" : "text-red-700"}>{notice.text}</p>}
        </div>
      </td>
    </tr>
  );
}
