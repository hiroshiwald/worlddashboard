"use client";

import type { MapFocus } from "@/hooks/useDashboardTable";
import { getThemeClasses } from "@/lib/theme";
import { useEntitiesTab } from "@/hooks/useEntitiesTab";
import { StatsStrip, ControlsRow, EntitiesTable, ErrorToast, SuccessToast } from "./entities";
import NamesScreen from "./names/NamesScreen";

interface EntitiesTabProps {
  dark: boolean;
  onEntitySelect: (id: number) => void;
  onOpenMap: (focus: MapFocus) => void;
}

interface TrackedProps {
  dark: boolean;
  onEntitySelect: (id: number) => void;
  onOpenMap: (focus: MapFocus) => void;
}

function EmptyState({ dark, message }: { dark: boolean; message: string }) {
  return <p className={`text-sm ${dark ? "text-slate-400" : "text-gray-500"}`}>{message}</p>;
}

function TrackedBody({ dark, tab, onEntitySelect, onOpenMap }: TrackedProps & { tab: ReturnType<typeof useEntitiesTab> }) {
  const {
    q, setQ, status, setStatus, fame, setFame, fameChecked, setFameChecked, fameLocked, setFameLocked,
    sort, setSort, stats, entities, total, loading, busyIds, updateEntity,
    offset, pageSize, setPageSize, hasPrev, hasNext, goPrev, goNext,
  } = tab;
  const t = getThemeClasses(dark);
  // The Tracked stat tile counts as the "status=tracked, fame=all,
  // fameChecked=all, !fameLocked" default, not as an active filter
  // narrowing an otherwise-broader view.
  const isFiltered = q.trim() !== "" || status !== "tracked" || fame !== "all" || fameChecked !== "all" || fameLocked;

  if (loading && !stats) return <EmptyState dark={dark} message="Loading entities..." />;
  if (!stats) return null;

  return (
    <>
      <StatsStrip
        stats={stats} dark={dark} status={status} fame={fame} fameChecked={fameChecked} fameLocked={fameLocked}
        setStatus={setStatus} setFame={setFame} setFameChecked={setFameChecked} setFameLocked={setFameLocked}
      />
      <ControlsRow q={q} setQ={setQ} status={status} setStatus={setStatus} fame={fame} setFame={setFame} t={t} />
      {entities.length === 0 ? (
        <EmptyState dark={dark} message={isFiltered ? "No entities match" : "No entities tracked yet"} />
      ) : (
        <EntitiesTable
          entities={entities} dark={dark} t={t} busyIds={busyIds} onPatch={updateEntity} onEntitySelect={onEntitySelect}
          onOpenMap={(id) => onOpenMap({ kind: "entity", id: String(id) })}
          offset={offset} total={total} hasPrev={hasPrev} hasNext={hasNext} goPrev={goPrev} goNext={goNext}
          pageSize={pageSize} onPageSizeChange={setPageSize} sort={sort} onSortChange={setSort}
        />
      )}
    </>
  );
}

/** The former Tracked view, below the names screen's link (spec 5.2). It
 * loads its entities only while it shows. */
function TrackedView(props: TrackedProps) {
  const tab = useEntitiesTab();
  const errors = [tab.error, tab.actionError].filter((m): m is string => m !== null);
  return (
    <>
      <ErrorToast messages={errors} dark={props.dark} onDismiss={tab.dismissErrors} />
      <SuccessToast toast={tab.toast} dark={props.dark} onDismiss={tab.dismissToast} />
      {tab.dbUnconfigured && <EmptyState dark={props.dark} message="Entity management requires a configured database." />}
      {!tab.dbUnconfigured && <TrackedBody {...props} tab={tab} />}
    </>
  );
}

export default function EntitiesTab({ dark, onEntitySelect, onOpenMap }: EntitiesTabProps) {
  return (
    <div className="max-w-[1920px] mx-auto px-4 md:px-6 py-4">
      <NamesScreen dark={dark} tracked={<TrackedView dark={dark} onEntitySelect={onEntitySelect} onOpenMap={onOpenMap} />} />
    </div>
  );
}
