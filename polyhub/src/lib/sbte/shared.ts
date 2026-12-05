import type { Database, Json } from "@/lib/database.types";

/**
 * Client-safe types and constants for the SBTE Kerala live notification sync.
 * Nothing in this file touches `node:*`, `cheerio` or `fetch`, so both Server
 * and Client Components may import from it.
 */

export type NotificationCategory = Database["public"]["Enums"]["notification_category"];
export type ContentStatus = Database["public"]["Enums"]["content_status"];
export type SbteUpstreamType = "notification" | "news";
export type NotificationSyncMode = "auto_publish" | "review";
export type NotificationSyncTrigger = "cron" | "admin" | "external";
export type NotificationSyncRunStatus = "success" | "failed" | "locked";

export const SBTE_SOURCE_NAME = "SBTE Kerala";
export const SBTE_LISTING_PAGE_URL = "https://www.sbte.kerala.gov.in/public/listNotifIndx";
export const SBTE_PARSER_VERSION = 1;

/** Feature flags stored in `app_settings` (publicly readable, super-admin writable). */
export const SYNC_SETTING_KEYS = {
  enabled: "notifications.sync_enabled",
  mode: "notifications.sync_mode",
  cooldownMinutes: "notifications.sync_cooldown_minutes",
} as const;

export const DEFAULT_SYNC_COOLDOWN_MINUTES = 15;
/** Even a forced admin "Sync now" cannot hit SBTE more than once per minute. */
export const MANUAL_SYNC_MIN_INTERVAL_SECONDS = 60;

/** Shape of each element sent to `ingest_sbte_notifications(p_items, ...)`. */
export type NormalizedSbteItem = {
  externalId: string;
  /** Fits the `char_length(title) between 5 and 240` check on university_notifications. */
  title: string;
  /** Untruncated title as printed on SBTE Kerala (also kept in `body` when shortened). */
  fullTitle: string;
  body: string;
  category: NotificationCategory;
  sourceUrl: string;
  sourceName: string;
  listingUrl: string;
  publishedOn: string | null;
  referenceNo: string | null;
  upstreamType: SbteUpstreamType;
  isNewOnSource: boolean;
  contentHash: string;
};

export type NotificationSyncRun = {
  id: string;
  status: NotificationSyncRunStatus;
  trigger_source: NotificationSyncTrigger;
  actor_id: string | null;
  started_at: string;
  finished_at: string;
  duration_ms: number | null;
  pages_fetched: number;
  fetched_count: number;
  inserted_count: number;
  updated_count: number;
  unchanged_count: number;
  adopted_count: number;
  excluded_count: number;
  error_code: string | null;
  error_message: string | null;
  details: Json;
};

export type NotificationSyncExclusion = {
  source_name: string;
  external_id: string;
  title: string | null;
  reason: string | null;
  excluded_by: string | null;
  created_at: string;
};

export type NotificationSyncSettings = {
  enabled: boolean;
  mode: NotificationSyncMode;
  cooldownMinutes: number;
};

export type NotificationSyncStatusPayload = {
  enabled: boolean;
  mode: NotificationSyncMode;
  cooldown_minutes: number;
  secret_configured: boolean;
  caller_is_admin: boolean;
  last_success_at: string | null;
  last_run: NotificationSyncRun | null;
  counts: {
    synced_total: number;
    synced_published: number;
    excluded_total: number;
  };
};

export type IngestNotificationsResult = {
  status: NotificationSyncRunStatus | "dry_run";
  run_id: string | null;
  reason?: string;
  fetched: number;
  inserted: number;
  updated: number;
  unchanged: number;
  adopted: number;
  excluded: number;
  mode: NotificationSyncMode;
};

export function isLiveSyncedNotification(row: { external_id: string | null }) {
  return Boolean(row.external_id);
}

export function parseSyncSettings(rows: { key: string; value: Json }[]): NotificationSyncSettings {
  const map = new Map(rows.map((row) => [row.key, row.value]));
  const rawMode = map.get(SYNC_SETTING_KEYS.mode);
  const rawCooldown = Number(map.get(SYNC_SETTING_KEYS.cooldownMinutes));
  return {
    enabled: map.get(SYNC_SETTING_KEYS.enabled) !== false,
    mode: rawMode === "review" ? "review" : "auto_publish",
    cooldownMinutes:
      Number.isFinite(rawCooldown) && rawCooldown >= 0 && rawCooldown <= 1440
        ? Math.floor(rawCooldown)
        : DEFAULT_SYNC_COOLDOWN_MINUTES,
  };
}
