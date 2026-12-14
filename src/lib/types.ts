export interface FeedItem {
  id: string;
  title: string;
  link: string;
  published: string;
  publishedEstimated?: true;
  /** Latest first_seen_at across this story's whole cluster (head + dup
   * members) — DB (cluster) mode only. Absent in live mode: there is no
   * cluster to aggregate over, so consumers must render unchanged when
   * this is undefined rather than inferring one from `published`. */
  updatedAt?: string;
  /** Article count across this story's whole cluster (head + dup members),
   * from the same cluster_updates aggregation as updatedAt — DB (cluster)
   * mode only. Absent in live mode: there is no cluster to count, so
   * consumers must render unchanged (no "+K" chip) when this is undefined. */
  clusterSize?: number;
  /** True when ingest tagged the article as AI (articles.is_ai) — DB mode
   * only. Absent in live mode, so the AI scope keeps no live item. */
  isAi?: boolean;
  summary: string;
  sourceName: string;
  sourceCategory: string;
  sourceTier: string;
  imageUrl: string;
}

export interface SourceMeta {
  name: string;
  category: string;
  tier: string;
  url: string;
  type: string;
  altUrl?: string;
  /** The publisher's home page, when the feed address is on another site
   * (a mirror or a retired host). The replacement search starts there. */
  site?: string;
}

export type FeedErrorType =
  | "timeout"
  | "dns"
  | "connection_refused"
  | "http_403"
  | "http_404"
  | "http_429"
  | "http_5xx"
  | "http_other"
  | "unknown"
  | "no_recent_items"; // a valid feed whose newest item is older than 7 days

export interface FeedDiagnostic {
  sourceName: string;
  sourceUrl: string;
  phase: "direct" | "relay" | "altUrl" | "failed";
  durationMs: number;
  error?: string;
  errorType?: FeedErrorType;
  httpStatus?: number;
  fromCache?: boolean;
}

export type SortDirection = "asc" | "desc";

export interface SortConfig {
  key: keyof FeedItem;
  direction: SortDirection;
}

export type UrgencyLevel =
  | "critical"
  | "warning"
  | "advisory"
  | "monitoring"
  | "system"
  | "neutral";

export type EntityType = "country" | "organization" | "region" | "person";

export interface ExtractedEntity {
  name: string;
  type: EntityType;
  mentions: number;
  itemIds: string[];
  urgencyBreakdown: Record<UrgencyLevel, number>;
  lastSeen: string;
  recentMentions: { hour: number; sixHour: number; day: number };
  cooccurrences: [string, number][];
  sentiment: number; // -1 (negative) to +1 (positive)
}

export type SignalType =
  | "surge"
  | "sentiment_deterioration"
  | "cross_category"
  | "novel_cooccurrence"
  | "escalation"
  | "novel_emergence";

export type SignalSeverity = "critical" | "warning" | "advisory";

export interface Signal {
  id: string;
  type: SignalType;
  severity: SignalSeverity;
  title: string;
  description: string;
  entities: string[];
  confidence: number;
  detectedAt: string;
  metric: number;
}

