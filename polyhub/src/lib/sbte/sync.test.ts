import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { NormalizedSbteItem, NotificationSyncStatusPayload } from "@/lib/sbte/shared";
import {
  authorizeSyncRequest,
  executeNotificationSync,
  secretsMatch,
  type SyncSupabaseClient,
} from "@/lib/sbte/sync";

const SECRET = "test-cron-secret-0123456789abcdef0123456789abcdef";
const NOW = new Date("2026-12-05T12:00:00.000Z").getTime();

const VALID_HTML = `<!doctype html><html><body><table>
  <thead><tr><th>#</th><th>Type</th><th>Reference</th><th>Title</th><th>Action</th></tr></thead>
  <tbody>
    <tr><td>1</td><td>Notification</td><td>04-12-2026<br>CTETVM/1962/2026-D1</td><td>Diploma Exam Timetable Nov 2026</td><td><a href="/downloadAttachment/11111111-1111-4111-8111-111111111111">Download</a></td></tr>
    <tr><td>2</td><td>Notification</td><td>03-12-2026<br>CTETVM/1962/2026-D1</td><td>Diploma Exam Notification Nov 2026</td><td><a href="/downloadAttachment/22222222-2222-4222-8222-222222222222">Download</a></td></tr>
    <tr><td>3</td><td>News</td><td>02-12-2026<br>C2/6770/2026</td><td>Revised academic circular December 2026</td><td><a href="/downloadAttachment/33333333-3333-4333-8333-333333333333">Download</a></td></tr>
  </tbody>
</table></body></html>`;

function makeStatus(overrides: Partial<NotificationSyncStatusPayload> = {}): NotificationSyncStatusPayload {
  return {
    enabled: true,
    mode: "auto_publish",
    cooldown_minutes: 15,
    secret_configured: true,
    caller_is_admin: false,
    last_success_at: null,
    last_run: null,
    counts: { synced_total: 0, synced_published: 0, excluded_total: 0 },
    ...overrides,
  };
}

type RpcCall = { fn: string; args?: Record<string, unknown> };

function mockSupabase(opts: {
  userId?: string | null;
  isAdmin?: boolean;
  status?: NotificationSyncStatusPayload | null;
  statusError?: { code?: string; message: string } | null;
  ingestResult?: Record<string, unknown>;
  existing?: { external_id: string; content_hash: string }[];
}) {
  const calls: RpcCall[] = [];
  const client: SyncSupabaseClient = {
    auth: {
      async getUser() {
        return { data: { user: opts.userId ? { id: opts.userId } : null } };
      },
    },
    async rpc(fn, args) {
      calls.push({ fn, args });
      if (fn === "is_admin") return { data: opts.isAdmin === true, error: null };
      if (fn === "notification_sync_status") {
        if (opts.statusError) return { data: null, error: opts.statusError };
        return { data: opts.status === null ? null : (opts.status ?? makeStatus()), error: null };
      }
      if (fn === "ingest_sbte_notifications") {
        return {
          data:
            opts.ingestResult ??
            ({
              status: (args?.p_run as { status?: string })?.status === "failed" ? "failed" : "success",
              run_id: "run-1",
              fetched: 3,
              inserted: 3,
              updated: 0,
              unchanged: 0,
              adopted: 0,
              excluded: 0,
              mode: "auto_publish",
            } satisfies Record<string, unknown>),
          error: null,
        };
      }
      throw new Error(`Unexpected rpc ${fn}`);
    },
    from() {
      return {
        select() {
          return {
            async in() {
              return { data: opts.existing ?? [] };
            },
          };
        },
      };
    },
  };
  return { client, calls };
}

const okFetch = (async () =>
  new Response(VALID_HTML, { status: 200, headers: { "content-type": "text/html" } })) as typeof fetch;

describe("sync authorization", () => {
  it("compares secrets in constant time and rejects short/empty expected secrets", () => {
    assert.equal(secretsMatch(SECRET, SECRET), true);
    assert.equal(secretsMatch("wrong-secret-value-0123456789", SECRET), false);
    assert.equal(secretsMatch("short", SECRET), false);
    assert.equal(secretsMatch("short", "short"), false);
    assert.equal(secretsMatch(null, SECRET), false);
    assert.equal(secretsMatch(SECRET, undefined), false);
  });

  it("accepts a valid bearer token and never downgrades an invalid bearer token to cookie auth", async () => {
    const { client } = mockSupabase({ userId: "admin-1", isAdmin: true });
    const cronReq = new Request("https://polyhub.test/api/notifications/sync", {
      headers: { authorization: `Bearer ${SECRET}` },
    });
    assert.deepEqual(await authorizeSyncRequest(cronReq, client, SECRET), { kind: "cron", secret: SECRET });

    const badReq = new Request("https://polyhub.test/api/notifications/sync", {
      headers: { authorization: "Bearer wrong-token-1234567890" },
    });
    assert.equal(await authorizeSyncRequest(badReq, client, SECRET), null);

    const cookieReq = new Request("https://polyhub.test/api/notifications/sync");
    assert.deepEqual(await authorizeSyncRequest(cookieReq, client, SECRET), { kind: "admin", userId: "admin-1" });

    const student = mockSupabase({ userId: "student-1", isAdmin: false });
    assert.equal(await authorizeSyncRequest(cookieReq, student.client, SECRET), null);
  });
});

describe("executeNotificationSync", () => {
  it("reports migration_required when RPCs are not yet deployed", async () => {
    const { client } = mockSupabase({
      statusError: { code: "PGRST202", message: "Could not find function public.notification_sync_status" },
    });
    const res = await executeNotificationSync({
      supabase: client,
      caller: { kind: "cron", secret: SECRET },
      fetchImpl: okFetch,
    });
    assert.equal(res.httpStatus, 503);
    assert.equal(res.body.error, "migration_required");
  });

  it("refuses cron sync until the secret hash is registered in Supabase", async () => {
    const { client } = mockSupabase({ status: makeStatus({ secret_configured: false }) });
    let fetched = false;
    const res = await executeNotificationSync({
      supabase: client,
      caller: { kind: "cron", secret: SECRET },
      fetchImpl: (async () => {
        fetched = true;
        return new Response(VALID_HTML);
      }) as typeof fetch,
    });
    assert.equal(res.httpStatus, 503);
    assert.equal(res.body.error, "sync_secret_not_registered");
    assert.equal(fetched, false);
  });

  it("honours notifications.sync_enabled without touching upstream", async () => {
    const { client, calls } = mockSupabase({ status: makeStatus({ enabled: false }) });
    let fetched = false;
    const res = await executeNotificationSync({
      supabase: client,
      caller: { kind: "cron", secret: SECRET },
      fetchImpl: (async () => {
        fetched = true;
        return new Response(VALID_HTML);
      }) as typeof fetch,
    });
    assert.equal(res.httpStatus, 200);
    assert.deepEqual(res.body, { status: "skipped", reason: "sync_disabled", enabled: false });
    assert.equal(fetched, false);
    assert.equal(calls.some((c) => c.fn === "ingest_sbte_notifications"), false);
  });

  it("enforces cooldown even if a cron caller asks for force=true", async () => {
    const recent = new Date(NOW - 5 * 60_000).toISOString();
    const { client } = mockSupabase({ status: makeStatus({ last_success_at: recent, cooldown_minutes: 15 }) });
    let fetched = false;
    const res = await executeNotificationSync({
      supabase: client,
      caller: { kind: "cron", secret: SECRET },
      force: true,
      nowMs: NOW,
      fetchImpl: (async () => {
        fetched = true;
        return new Response(VALID_HTML);
      }) as typeof fetch,
    });
    assert.equal(res.httpStatus, 200);
    assert.equal(res.body.reason, "cooldown");
    assert.equal(res.body.retryAfterSeconds, 600);
    assert.equal(fetched, false);
  });

  it("rate-limits forced admin syncs to one per minute", async () => {
    const { client } = mockSupabase({
      userId: "admin-1",
      isAdmin: true,
      status: makeStatus({
        last_run: {
          id: "r0",
          status: "success",
          trigger_source: "admin",
          actor_id: "admin-1",
          started_at: new Date(NOW - 20_000).toISOString(),
          finished_at: new Date(NOW - 19_000).toISOString(),
          duration_ms: 1000,
          pages_fetched: 1,
          fetched_count: 3,
          inserted_count: 3,
          updated_count: 0,
          unchanged_count: 0,
          adopted_count: 0,
          excluded_count: 0,
          error_code: null,
          error_message: null,
          details: {},
        },
      }),
    });
    const res = await executeNotificationSync({
      supabase: client,
      caller: { kind: "admin", userId: "admin-1" },
      force: true,
      nowMs: NOW,
      fetchImpl: okFetch,
    });
    assert.equal(res.httpStatus, 429);
    assert.equal(res.body.reason, "manual_rate_limited");
    assert.equal(res.body.retryAfterSeconds, 40);
  });

  it("fetches, ingests and revalidates pages on a successful cron run", async () => {
    const { client, calls } = mockSupabase({});
    let revalidated = 0;
    const res = await executeNotificationSync({
      supabase: client,
      caller: { kind: "cron", secret: SECRET },
      nowMs: NOW,
      fetchImpl: okFetch,
      revalidate: () => {
        revalidated += 1;
      },
    });
    assert.equal(res.httpStatus, 200);
    assert.equal(res.body.status, "success");
    assert.equal(res.body.inserted, 3);
    assert.equal(revalidated, 1);

    const ingest = calls.find((c) => c.fn === "ingest_sbte_notifications");
    assert.ok(ingest);
    assert.equal(ingest.args?.p_sync_secret, SECRET);
    const items = ingest.args?.p_items as NormalizedSbteItem[];
    assert.equal(items.length, 3);
    assert.equal(items[0].externalId, "sbte:11111111-1111-4111-8111-111111111111");
    assert.equal(items[0].category, "timetable");
  });

  it("supports admin dry-run previews without writing or revalidating", async () => {
    const parsed = (await import("@/lib/sbte/parse")).parseSbteNotificationsHtml(
      VALID_HTML,
      "https://www.sbte.kerala.gov.in/public/listNotif/all?page=1",
    ).items;
    const { client, calls } = mockSupabase({
      existing: [
        { external_id: parsed[0].externalId, content_hash: parsed[0].contentHash },
        { external_id: parsed[1].externalId, content_hash: "0".repeat(64) },
      ],
    });
    let revalidated = false;
    const res = await executeNotificationSync({
      supabase: client,
      caller: { kind: "admin", userId: "admin-1" },
      dryRun: true,
      nowMs: NOW,
      fetchImpl: okFetch,
      revalidate: () => {
        revalidated = true;
      },
    });
    assert.equal(res.httpStatus, 200);
    assert.equal(res.body.status, "dry_run");
    assert.equal(res.body.newCount, 1);
    assert.equal(res.body.changedCount, 1);
    assert.equal(res.body.unchangedCount, 1);
    assert.equal(revalidated, false);
    assert.equal(calls.some((c) => c.fn === "ingest_sbte_notifications"), false);
  });

  it("records upstream layout changes as failed runs and leaves existing data untouched", async () => {
    const { client, calls } = mockSupabase({});
    let revalidated = false;
    const res = await executeNotificationSync({
      supabase: client,
      caller: { kind: "cron", secret: SECRET },
      nowMs: NOW,
      fetchImpl: (async () =>
        new Response("<html><body>Under maintenance</body></html>", {
          status: 200,
          headers: { "content-type": "text/html" },
        })) as typeof fetch,
      revalidate: () => {
        revalidated = true;
      },
    });
    assert.equal(res.httpStatus, 502);
    assert.equal(res.body.status, "failed");
    assert.equal(res.body.error, "upstream_format_changed");
    assert.equal(res.body.existingDataUntouched, true);
    assert.equal(revalidated, false);

    const ingest = calls.find((c) => c.fn === "ingest_sbte_notifications");
    assert.ok(ingest);
    assert.deepEqual(ingest.args?.p_items, []);
    assert.equal((ingest.args?.p_run as { status: string }).status, "failed");
  });
});
