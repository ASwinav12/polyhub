# Live SBTE Kerala notifications

PolyHub mirrors the newest official circulars and news from the **SBTE Kerala Information Corner**
(`https://www.sbte.kerala.gov.in/public/listNotifIndx`) into `public.university_notifications`, so they
appear on `/notifications`, `/notifications/[id]`, the home page, and global search — without duplicates
and **without introducing a Supabase service-role key**.

## How it works

```text
Scheduler (Vercel Cron / GitHub Actions / cron-job.org)
   │  GET or POST /api/notifications/sync
   │  Authorization: Bearer <CRON_SECRET>          (or admin session cookie from the console)
   ▼
src/app/api/notifications/sync/route.ts
   │  1. Constant-time CRON_SECRET check OR is_admin() session check
   │  2. notification_sync_status() RPC → enabled flag, mode, cooldown, last run
   │  3. fetchSbteNotifications() → HTTPS allowlist, 15s timeout, 1 retry, 2 MB cap, circuit breaker
   │  4. parseSbteNotificationsHtml() → cheerio table parser, category rules, <=240-char DB titles
   │  5. ingest_sbte_notifications() RPC → advisory lock, SQL host re-validation, dedup/adopt/upsert,
   │     exclusions, notification_sync_runs audit row, moderation_logs entry
   │  6. revalidatePath("/notifications"), "/"
   ▼
Supabase (publishable key only)
   ├── university_notifications       → /notifications, /notifications/[id], home page, global_search
   ├── notification_sync_runs         → Admin → Notifications → Live SBTE Kerala sync (recent runs)
   ├── notification_sync_exclusions   → tombstones so deleted/rejected items never resurrect
   ├── notification_sync_auth         → SHA-256 hash of CRON_SECRET (no client privileges, RLS on)
   └── app_settings                   → public feature flags (enabled / mode / cooldown)
```

## Files

| File | Change |
| --- | --- |
| `supabase/migrations/20261205000100_live_sbte_notifications.sql` | New columns/indexes on `university_notifications`, sync tables, `app_settings` defaults, `notification_sync_status` & `ingest_sbte_notifications` RPCs, exclusion hooks in admin RPCs, reference search in `global_search`, internal-flag support in `tg_notification_before_insert`. |
| `src/lib/sbte/shared.ts` | Client-safe types, setting keys, parser version, helpers. |
| `src/lib/sbte/config.ts` | Official Kerala host allowlist, URL sanitizer (`toSafeOfficialUrl`), timeouts/budgets. |
| `src/lib/sbte/classify.ts` | Deterministic `notification_category` rules + 240-char title fitter. |
| `src/lib/sbte/parse.ts` | Cheerio HTML table parser: dates (`DD-MM-YYYY`), reference numbers, upstream type, `new.gif` badge, external IDs, content hashes, in-batch dedup. |
| `src/lib/sbte/fetch.ts` | Polite paginated fetcher with timeout, single retry on 429/5xx/network errors, redirect allowlist, size cap and `<3 rows` layout-change circuit breaker. |
| `src/lib/sbte/sync.ts` | Orchestration: auth, cooldowns, manual rate limit, admin-only force/dry-run/backfill, failure recording. |
| `src/lib/sbte/sbte.test.ts`, `src/lib/sbte/sync.test.ts` | 22 unit tests (`npm run test:sbte`) using `node:test` + `tsx`. |
| `src/app/api/notifications/sync/route.ts` | `GET` (Vercel Cron) and `POST` (admin console / external schedulers) handler (`nodejs`, `maxDuration = 60`). |
| `scripts/set-sync-secret.mjs` | Registers the SHA-256 hash of `CRON_SECRET` in Postgres (`npm run db:set-sync-secret`). |
| `src/app/notifications/page.tsx`, `[id]/page.tsx` | Live sync freshness banner, source filter (`?source=sbte`), circular-number search, reference badges, direct official PDF links, accurate mirror disclaimer. |
| `src/components/notifications/notification-badges.tsx` | Shared origin/category/reference badges (`Official · SBTE live` vs `Official · verified`). |
| `src/components/admin/notification-sync-card.tsx` | Admin sync status, **Sync now**, **Preview upstream (dry run)**, recent runs, exclusions with **Allow re-sync**, super-admin settings. |
| `src/components/admin/admin-panels.tsx`, `admin-console.tsx`, `src/app/admin/page.tsx` | Filter/search notifications by status, origin, category and text; restore rejected items; `/admin?tab=notifications` deep link. |
| `src/lib/queries.ts`, `src/lib/database.types.ts` | Source filter + reference search, `getLiveNotificationSyncSummary`, admin sync data, updated generated types. |
| `vercel.json` | Vercel Cron schedule (`17 1 * * *`, daily at 06:47 IST — Hobby-safe). |
| `../.github/workflows/sync-notifications.yml` | Optional GitHub Actions scheduler (every 4 hours + manual dispatch). |
| `scripts/qa/run.mjs` | E2E checks for 401 auth, student privilege denial, secret-table isolation, idempotent ingest, host guard, reference search and no-resurrection tombstones. |

## Environment variables

| Variable | Required | Purpose |
| --- | --- | --- |
| `CRON_SECRET` | Yes (for scheduled runs) | Random secret (64 hex chars recommended). Vercel Cron automatically sends `Authorization: Bearer $CRON_SECRET` when this is set. Its SHA-256 hash must also be registered in Postgres (below). |
| `SBTE_NOTIFICATIONS_URL` | No | Override listing URL (default `https://www.sbte.kerala.gov.in/public/listNotif/all`). Must be HTTPS on an allowlisted Kerala technical-education domain. |
| `SBTE_SYNC_USER_AGENT` | No | Override outbound `User-Agent` (default `PolyHub-NotificationSync/1.0 (+<NEXT_PUBLIC_SITE_URL>)`). |
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Existing | Used by the sync route. **No `SUPABASE_SERVICE_ROLE_KEY` is used or needed.** |
| `NEXT_PUBLIC_SITE_URL` | Existing (production) | Used in the default `User-Agent` contact URL. |

> Never put `CRON_SECRET` in `app_settings` — `app_settings` is intentionally readable by anonymous visitors.

## Setup

From `polyhub/`:

```bash
# 1. Apply migration 20261205000100_live_sbte_notifications.sql
npm run db:migrate

# 2a. Generate a new CRON_SECRET and register its SHA-256 hash in Supabase.
#     Copy the printed CRON_SECRET=... line into .env.local and your host's env vars.
npm run db:set-sync-secret -- --generate

# 2b. OR, if CRON_SECRET is already in .env.local:
npm run db:set-sync-secret
```

Rotating the secret later is just setting the new `CRON_SECRET` in your host and re-running
`npm run db:set-sync-secret`. Until a secret is registered, scheduled calls return `503
sync_secret_not_registered`, while signed-in admins can still use **Sync now** in `/admin?tab=notifications`.

## Scheduling

Pick **one** primary scheduler. If two fire together, the database cooldown and Postgres advisory lock
(`pg_try_advisory_xact_lock(hashtext('polyhub:sbte_notification_sync'))`) prevent duplicate scraping.

### Option A — Vercel Cron (`vercel.json`)

```json
{
  "crons": [{ "path": "/api/notifications/sync", "schedule": "17 1 * * *" }]
}
```

- Defaults to **once daily at 01:17 UTC (06:47 IST)** because the connected `polyhub` Vercel project is on
  the **Hobby** plan — Vercel rejects Hobby deployments whose cron expression runs more than once per day.
- `vercel.json` lives in `polyhub/`, matching the project's Vercel **Root Directory** (`polyhub`).
- Vercel invokes `GET /api/notifications/sync` with `Authorization: Bearer $CRON_SECRET` automatically;
  Vercel's internal cron runner works even when Deployment Protection (SSO) is enabled.
- On Vercel **Pro** you can change the schedule to `"17 */4 * * *"` (every 4 hours). On Hobby, if you want
  4-hour updates instead of daily, remove/empty `crons` in `vercel.json` and use Option B.

### Option B — GitHub Actions (`.github/workflows/sync-notifications.yml`)

1. Repository → **Settings → Secrets and variables → Actions**:
   - Secret `CRON_SECRET`: the same value registered in step 2.
   - Variable `APP_URL`: your production origin, e.g. `https://polyhub.example.com`.
2. Run once manually via **Actions → Sync SBTE Kerala notifications → Run workflow**.
3. If **Vercel Deployment Protection** (Vercel Authentication / SSO) is enabled on your production domain,
   also add an Actions secret `VERCEL_PROTECTION_BYPASS` (Vercel → Project Settings → Deployment Protection →
   **Protection Bypass for Automation**); the workflow sends it as `x-vercel-protection-bypass` when present.
4. It runs at `:47` every 4 hours. Note GitHub disables scheduled workflows after 60 days of repository
   inactivity and can delay runs during peak load.

### Option C — Any external cron (cron-job.org, Uptime Kuma, systemd)

```bash
curl -fsS -X POST "https://your-domain.example/api/notifications/sync" \
  -H "Authorization: Bearer $CRON_SECRET" \
  -H "Content-Type: application/json" \
  --max-time 90 \
  -d '{}'
```

### Option D — Supabase `pg_cron` + `pg_net` (database-side)

If you prefer scheduling inside Supabase, enable `pg_cron` and `pg_net` in the Supabase dashboard, store
the app URL and secret in **Supabase Vault** (never in `app_settings`), then schedule:

```sql
select cron.schedule(
  'polyhub-sbte-sync',
  '23 */4 * * *',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'polyhub_app_url')
             || '/api/notifications/sync',
    headers := jsonb_build_object(
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'polyhub_cron_secret'),
      'Content-Type', 'application/json'
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 60000
  );
  $$
);
```

## `app_settings` controls (super admin)

Editable in **Admin → Notifications → Live SBTE Kerala sync** (or SQL by a super admin):

| Key | Default | Values |
| --- | --- | --- |
| `notifications.sync_enabled` | `true` | `false` pauses scheduled runs (admins can still force a manual sync). |
| `notifications.sync_mode` | `"auto_publish"` | `"auto_publish"` publishes allowlisted SBTE items immediately as `approved`; `"review"` inserts them as `pending` for one-click **Verify and publish**. Switching from `review` to `auto_publish` publishes previously unreviewed synced items, but never overrides an admin hide/reject. |
| `notifications.sync_cooldown_minutes` | `15` | `0`–`1440`. Minimum gap after a successful run before a scheduled run scrapes SBTE again. Failed runs do not start a cooldown, so transient outages recover on the next scheduled tick. |

## Deduplication & moderation guarantees

1. **External ID:** `/downloadAttachment/<uuid>` becomes `sbte:<uuid>`, protected by a unique partial
   index on `(source_name, external_id) where external_id is not null`.
2. **No-op detection:** a SHA-256 `content_hash` over normalized title, category, date, reference, URL
   and upstream type distinguishes `unchanged` from `updated` rows.
3. **Manual-row adoption:** on first sync, an existing non-rejected row with the same `source_url`, or the
   same normalized title + `published_on`, or the same `reference_no` + `published_on` is **adopted**
   (tagged with `external_id`) instead of duplicated.
4. **Admin decisions win:**
   - **Hide** (`status → 'pending'` with `admin_note`) is preserved on later syncs.
   - **Reject** and **Delete** write a tombstone in `notification_sync_exclusions`, so future syncs count
     the item as `excluded` and never re-add it. Admins can undo this with **Restore** (for rejected rows)
     or **Allow re-sync** (in the exclusions list).
5. **Truthful badges:** auto-published mirror rows have `verified_by = null` and display
   `Official · SBTE live`; rows individually approved by an admin display `Official · verified`.

## Upstream changes & failures

- Fetch uses a 15s timeout and one retry (on network errors, timeouts, HTTP 429 and 5xx), streams at most
  2 MB, verifies redirects stay on allowlisted hosts, and checks the response is HTML.
- Every extracted URL must be HTTPS on `sbte.kerala.gov.in`, `sitttrkerala.ac.in`, `dtekerala.gov.in` or
  `tekerala.org` — checked **both** in TypeScript and again by regex inside `ingest_sbte_notifications`.
- SBTE titles longer than 240 characters are shortened on a word boundary for `title` (DB check is
  `5..240`) while the full title is preserved at the top of `body`.
- **Circuit breaker:** SBTE's archive goes back years, so page 1 normally has 20 rows. If page 1 yields
  fewer than 3 valid items, the run aborts with `upstream_format_changed`. Failed runs are recorded in
  `notification_sync_runs` and `moderation_logs` and surfaced as a warning in the Admin console; **existing
  notifications are never deleted or modified on a failed run**.
- If SBTE redesigns the table: inspect the HTML, update selectors in `src/lib/sbte/parse.ts`, add a fixture
  to `src/lib/sbte/sbte.test.ts`, run `npm run test:sbte`, and verify with **Preview upstream (dry run)**.

## Testing

```bash
# 1. Unit tests (parser, categories, date/URL guards, retries, circuit breaker, auth, cooldowns, dry-run)
npm run test:sbte

# 2. Static checks & production build
npm run lint
npx tsc --noEmit
npm run build

# 3. Local endpoint check (with `npm run dev` running and CRON_SECRET in .env.local)
curl -i http://localhost:3000/api/notifications/sync                       # expect 401
curl -sS -H "Authorization: Bearer $CRON_SECRET" \
  http://localhost:3000/api/notifications/sync | jq                        # expect inserted/unchanged counts
curl -sS -H "Authorization: Bearer $CRON_SECRET" \
  http://localhost:3000/api/notifications/sync | jq                        # second call within 15 min -> "cooldown"

# 4. Full E2E suite against the linked Supabase project (with `npm run dev` in another terminal)
npm run qa
```

### Manual smoke test

1. Open `/admin?tab=notifications` as a super admin.
2. Click **Preview upstream (dry run)** — confirm parsed counts and sample titles/categories look right
   and nothing was written.
3. Click **Sync now** — new items appear in the list with the **SBTE live** badge; run a second sync after
   a minute (or wait for cron) and confirm counts show `unchanged` with `0 new`.
4. Open `/notifications?source=sbte`, filter by **Examination timetables**, and search for a circular
   number such as `CTETVM` — both `/notifications` and the navbar global search should return the item.
5. Click **Official circular (PDF)** — it should open `https://www.sbte.kerala.gov.in/downloadAttachment/...`
   in a new tab.
6. Delete one synced item in Admin, click **Sync now** after a minute, and confirm it is counted under
   `excluded` rather than re-created.
