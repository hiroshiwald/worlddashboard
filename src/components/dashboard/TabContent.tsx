import dynamic from "next/dynamic";
import { FeedItem } from "@/lib/types";
import type { MapFocus } from "@/hooks/useDashboardTable";
import type { Scope } from "@/lib/ai/scope";

const BriefTab = dynamic(() => import("../BriefTab"), {
  ssr: false,
  loading: () => (
    <div className="flex items-center justify-center h-full">
      <p className="text-sm text-gray-400">Loading brief...</p>
    </div>
  ),
});

const MapTab = dynamic(() => import("../MapTab"), {
  ssr: false,
  loading: () => (
    <div className="flex items-center justify-center h-full">
      <p className="text-sm text-gray-400">Loading map...</p>
    </div>
  ),
});

const NetworkTab = dynamic(() => import("../NetworkTab"), {
  ssr: false,
  loading: () => (
    <div className="flex items-center justify-center h-full">
      <p className="text-sm text-gray-400">Loading network...</p>
    </div>
  ),
});

const DevelopmentsTab = dynamic(() => import("../DevelopmentsTab"), {
  ssr: false,
  loading: () => (
    <div className="flex items-center justify-center h-full">
      <p className="text-sm text-gray-400">Analyzing developments...</p>
    </div>
  ),
});

const EntitiesTab = dynamic(() => import("../EntitiesTab"), {
  ssr: false,
  loading: () => (
    <div className="flex items-center justify-center h-full">
      <p className="text-sm text-gray-400">Loading entities...</p>
    </div>
  ),
});

function tabLoading(label: string) {
  function TabLoading() {
    return (
      <div className="flex items-center justify-center h-full">
        <p className="text-sm text-gray-400">Loading {label}...</p>
      </div>
    );
  }
  return TabLoading;
}

const NewsfeedTab = dynamic(() => import("../newsfeed/NewsfeedTab"), { ssr: false, loading: tabLoading("newsfeed") });
const EntityMapTab = dynamic(() => import("../entitymap/EntityMapTab"), { ssr: false, loading: tabLoading("entity map") });
const StatusTab = dynamic(() => import("../status/StatusTab"), { ssr: false, loading: tabLoading("feed status") });

interface TabContentProps {
  activeTab: string;
  items: FeedItem[];
  filteredItems: FeedItem[];
  dark: boolean;
  searchQuery: string;
  /** Changes after each article fetch; the Status tab reloads on a change. */
  dataVersion: string | null;
  onEntityClick: (name: string) => void;
  onEntitySelect: (id: number) => void;
  mapFocus: MapFocus;
  onOpenMap: (focus: MapFocus) => void;
  /** The DB tabs fetch with it; key={scope} gives each scope a fresh tab state.
   * items and filteredItems arrive already scoped. */
  scope: Scope;
}

export default function TabContent({ activeTab, items, filteredItems, dark, searchQuery, dataVersion, onEntityClick, onEntitySelect, mapFocus, onOpenMap, scope }: TabContentProps) {
  if (activeTab === "feeds") return null;
  // Brief, Developments, and Entities are DB-backed, independent of the
  // live feed items array, so they aren't gated behind items.length like
  // the tabs below.
  if (activeTab === "brief") return <BriefTab dark={dark} onEntityClick={onEntityClick} />;
  if (activeTab === "developments") return <DevelopmentsTab dark={dark} onEntityClick={onEntityClick} />;
  if (activeTab === "entities") {
    return <EntitiesTab key={scope} scope={scope} dark={dark} onEntitySelect={onEntitySelect} onOpenMap={onOpenMap} />;
  }
  if (activeTab === "newsfeed") return <NewsfeedTab key={scope} scope={scope} dark={dark} searchQuery={searchQuery} onOpenMap={onOpenMap} />;
  if (activeTab === "entitymap") return <EntityMapTab key={scope} scope={scope} dark={dark} focus={mapFocus} />;
  if (activeTab === "status") return <StatusTab key={scope} scope={scope} dark={dark} searchQuery={searchQuery} dataVersion={dataVersion} />;
  if (items.length === 0) return null;

  switch (activeTab) {
    case "map":
      return <MapTab items={filteredItems} dark={dark} onEntityClick={onEntityClick} />;
    case "network":
      return <NetworkTab items={items} dark={dark} onEntityClick={onEntityClick} />;
    default:
      return null;
  }
}
