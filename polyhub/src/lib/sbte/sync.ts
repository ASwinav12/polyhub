import { createHash, timingSafeEqual } from "node:crypto";
import { MAX_PAGES_HARD_LIMIT } from "@/lib/sbte/config";
import { SbteFetchError, fetchSbteNotifications } from "@/lib/sbte/fetch";
import {
  MANUAL_SYNC_MIN_INTERVAL_SECONDS,
  SBTE_PARSER_VERSION,
  type IngestNotificationsResult,
  type NormalizedSbteItem,
  type NotificationSyncStatusPayload,
} from "@/lib/sbte/shared";

export type SyncCaller =
  | { kind: "cron"; secret: string }
  | { kind: "admin"; userId: string };

/** Minimal structural Supabase surface so orchestration is unit-testable. */
export interface SyncSupabaseClient {
  auth: {
    getUser(): Promise<{ data: { user: { id: string } | null } }>;
  };
  rpc(
    fn: string,
    args?: Record<string, unknown>,
  ): Promise<{ data: unknown; error: { code?: string; message: string } | null }>;
  from(table: string): unknown;
}

export type SyncHttpResult = {
  httpStatus: number;
  body: Record<string, unknown>;
};

/**
 * Constant-time comparison via fixed-length SHA-256 digests so unequal input
 * lengths never short-circuit or leak secret length.
 */
export function secretsMatch(provided: string | null | undefined, expected: string | undefined): boolean {
  if (!provided || !expected || expected.length < 16) return false;
  const a = createHash("sha256").update(provided, "utf8").digest();
  const b = createHash("sha256").update(expected, "utf8").digest();
  return timingSafeEqual(a, b);
}

function bearerToken(request: Request): string | null {
  const header = request.headers.get("authorization") ?? "";
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : null;
}

/**
 * Authorizes a sync call either by Vercel/external `CRON_SECRET` bearer token
 * or by an active administrator session cookie (checked in Postgres).
 */
export async function authorizeSyncRequest(
  request: Request,
  supabase: SyncSupabaseClient,
  cronSecret = process.env.CRON_SECRET,
): Promise<SyncCaller | null> {
  const token = bearerToken(request);
  if (token && secretsMatch(token, cronSecret)) {
    return { kind: "cron", secret: cronSecret! };
  }

  // Never fall back to cookie admin auth when a wrong bearer token was sent
  // by a browser fetch that also carries cookies? An admin UI sends no bearer
  // token; a wrong bearer token is always rejected.
  if (token) return null;

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;
  const { data: isAdmin } = await supabase.rpc("is_admin");
  if (isAdmin !== true) return null;
  return { kind: "admin", userId: user.id };
}

function secondsSince(iso: string | null | undefined, nowMs: number): number {
  if (!iso) return Number.POSITIVE_INFINITY;
  const time = new Date(iso).getTime();
  if (Number.isNaN(time)) return Number.POSITIVE_INFINITY;
  return (nowMs - time) / 1000;
}

function isMissingMigration(error: { code?: string; message: string }) {
  return (
    error.code === "PGRST202" ||
    error.code === "42883" ||
    error.message.includes("notification_sync_status") ||
    error.message.includes("ingest_sbte_notifications")
  );
}

type ExistingRow = { external_id: string | null; content_hash: string | null };

async function previewAgainstDatabase(supabase: SyncSupabaseClient, items: NormalizedSbteItem[]) {
  const ids = items.map((item) => item.externalId);
  const builder = supabase.from("university_notifications") as {
    select(cols: string): { in(col: string, values: string[]): PromiseLike<{ data: unknown }> };
  };
  const { data } = await builder.select("external_id, content_hash").in("external_id", ids);
  const existing = new Map(
    ((data ?? []) as ExistingRow[])
      .filter((row) => row.external_id)
      .map((row) => [row.external_id as string, row.content_hash]),
  );
  let newCount = 0;
  let changedCount = 0;
  let unchangedCount = 0;
  for (const item of items) {
    if (!existing.has(item.externalId)) newCount += 1;
    else if (existing.get(item.externalId) !== item.contentHash) changedCount += 1;
    else unchangedCount += 1;
  }
  return { newCount, changedCount, unchangedCount };
}

export async function executeNotificationSync(options: {
  supabase: SyncSupabaseClient;
  caller: SyncCaller;
  force?: boolean;
  dryRun?: boolean;
  pages?: number;
  listUrl?: string;
  fetchImpl?: typeof fetch;
  revalidate?: () => void;
  nowMs?: number;
  cronSecretConfigured?: boolean;
}): Promise<SyncHttpResult> {
  const { supabase, caller } = options;
  // Force, dry-run and multi-page backfills are strictly admin capabilities;
  // possession of the cron secret alone can never bypass cooldowns.
  const isAdmin = caller.kind === "admin";
  const force = isAdmin && options.force === true;
  const dryRun = isAdmin && options.dryRun === true;
  const pages = isAdmin ? Math.min(Math.max(1, options.pages ?? 1), MAX_PAGES_HARD_LIMIT) : 1;
  const secret = isAdmin ? null : caller.secret;
  const nowMs = options.nowMs ?? Date.now();

  if (!isAdmin && options.cronSecretConfigured === false) {
    return {
      httpStatus: 503,
      body: {
        status: "error",
        error: "sync_secret_not_registered",
        message: "Register CRON_SECRET in Supabase first: npm run db:set-sync-secret",
      },
    };
  }

  const { data: rawStatus, error: statusError } = await supabase.rpc("notification_sync_status", {
    p_sync_secret: secret,
  });
  if (statusError || !rawStatus) {
    if (statusError && isMissingMigration(statusError)) {
      return {
        httpStatus: 503,
        body: {
          status: "error",
          error: "migration_required",
          message:
            "Live sync migration is not applied yet. Run `npm run db:migrate` (20261205000100_live_sbte_notifications.sql).",
        },
      };
    }
    return {
      httpStatus: 403,
      body: { status: "error", error: "forbidden", message: "Not authorized to sync notifications." },
    };
  }

  const status = rawStatus as NotificationSyncStatusPayload;
  if (!isAdmin && !status.secret_configured) {
    return {
      httpStatus: 503,
      body: {
        status: "error",
        error: "sync_secret_not_registered",
        message: "Register CRON_SECRET in Supabase first: npm run db:set-sync-secret",
      },
    };
  }

  if (!status.enabled && !force && !dryRun) {
    return {
      httpStatus: 200,
      body: { status: "skipped", reason: "sync_disabled", enabled: false },
    };
  }

  if (force && !dryRun) {
    const sinceLast = secondsSince(status.last_run?.started_at, nowMs);
    if (sinceLast < MANUAL_SYNC_MIN_INTERVAL_SECONDS) {
      const retryAfterSeconds = Math.ceil(MANUAL_SYNC_MIN_INTERVAL_SECONDS - sinceLast);
      return {
        httpStatus: 429,
        body: {
          status: "skipped",
          reason: "manual_rate_limited",
          retryAfterSeconds,
          message: `Please wait ${retryAfterSeconds}s before forcing another sync.`,
        },
      };
    }
  }

  if (!force && !dryRun && status.cooldown_minutes > 0) {
    const cooldownSeconds = status.cooldown_minutes * 60;
    const sinceSuccess = secondsSince(status.last_success_at, nowMs);
    if (sinceSuccess < cooldownSeconds) {
      return {
        httpStatus: 200,
        body: {
          status: "skipped",
          reason: "cooldown",
          lastSuccessAt: status.last_success_at,
          retryAfterSeconds: Math.ceil(cooldownSeconds - sinceSuccess),
        },
      };
    }
  }

  const startedAt = new Date(nowMs).toISOString();
  const triggerSource = isAdmin ? "admin" : "cron";

  try {
    const fetched = await fetchSbteNotifications({
      maxPages: pages,
      listUrl: options.listUrl,
      fetchImpl: options.fetchImpl,
    });

    if (dryRun) {
      const preview = await previewAgainstDatabase(supabase, fetched.items);
      return {
        httpStatus: 200,
        body: {
          status: "dry_run",
          mode: status.mode,
          parsed: fetched.items.length,
          pagesFetched: fetched.pagesFetched,
          ...preview,
          skippedUpstream: fetched.skipped.length,
          items: fetched.items.slice(0, 10).map((item) => ({
            externalId: item.externalId,
            title: item.title,
            category: item.category,
            publishedOn: item.publishedOn,
            referenceNo: item.referenceNo,
            sourceUrl: item.sourceUrl,
          })),
        },
      };
    }

    const { data: rawResult, error: ingestError } = await supabase.rpc("ingest_sbte_notifications", {
      p_items: fetched.items,
      p_run: {
        status: "success",
        trigger_source: triggerSource,
        started_at: startedAt,
        pages_fetched: fetched.pagesFetched,
        details: {
          source_url: fetched.sourceUrl,
          parser_version: SBTE_PARSER_VERSION,
          attempts: fetched.attempts,
          candidate_rows: fetched.candidateRows,
          skipped_rows: fetched.skipped.slice(0, 20),
        },
      },
      p_sync_secret: secret,
    });

    if (ingestError || !rawResult) {
      return {
        httpStatus: 500,
        body: {
          status: "error",
          error: "ingest_failed",
          message: "Fetched SBTE notifications but could not save them. Existing items were not modified.",
        },
      };
    }

    const result = rawResult as IngestNotificationsResult;
    if (result.status === "locked") {
      return { httpStatus: 200, body: { ...result, message: "Another sync is already running." } };
    }

    if (result.status === "success") {
      options.revalidate?.();
      return {
        httpStatus: 200,
        body: {
          ...result,
          pagesFetched: fetched.pagesFetched,
          durationMs: Date.now() - nowMs,
        },
      };
    }

    return { httpStatus: 502, body: result as unknown as Record<string, unknown> };
  } catch (error) {
    const fetchError =
      error instanceof SbteFetchError
        ? error
        : new SbteFetchError("upstream_unreachable", "Unexpected error while fetching SBTE notifications.");

    // Persist the failure so admins can see upstream outages/layout changes in
    // the console. p_items = [] guarantees existing notifications are untouched.
    const { data: recorded } = await supabase.rpc("ingest_sbte_notifications", {
      p_items: [],
      p_run: {
        status: "failed",
        trigger_source: triggerSource,
        started_at: startedAt,
        pages_fetched: 0,
        error_code: fetchError.code,
        error_message: fetchError.message,
        details: { parser_version: SBTE_PARSER_VERSION, http_status: fetchError.httpStatus ?? null },
      },
      p_sync_secret: secret,
    });

    const runId = (recorded as IngestNotificationsResult | null)?.run_id ?? null;
    const httpStatus =
      fetchError.code === "upstream_timeout"
        ? 504
        : fetchError.code === "invalid_source_url"
          ? 500
          : 502;

    return {
      httpStatus,
      body: {
        status: "failed",
        runId,
        error: fetchError.code,
        message: fetchError.message,
        existingDataUntouched: true,
      },
    };
  }
}
