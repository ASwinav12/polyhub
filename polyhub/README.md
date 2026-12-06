# PolyHub

Study library, community and admin console for Kerala polytechnic students.
Next.js 16 (App Router, TypeScript, Tailwind v4) on Supabase (Postgres, Auth, Storage, Realtime).

## Run locally

```bash
npm install
npm run dev        # http://localhost:3000
```

`.env.local` holds `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` and
`SUPABASE_PROJECT_REF`. The database password lives in `.secrets/supabase-db-password.txt`
(git-ignored). No service-role key is used anywhere in the app.

`npm run dev` starts `scripts/dev-server.mjs`, a thin wrapper around `next dev` for the
workspace preview, which reaches the server through a proxied host inside a sandboxed iframe.
Next.js 16 answers cross-site requests for `/_next/*` with 403, which also blocks the HMR
socket and leaves the page unhydrated; the wrapper removes the `Origin` and `Sec-Fetch-*`
headers on those requests for proxied hosts only. `npm run dev:next` runs the stock CLI.
With the wrapper `next.config.ts` is not watched, so restart after changing it.

A sandboxed iframe cannot read or write cookies, so inside the embedded preview every page
behaves as a signed-out visitor. Open the preview URL in its own tab to sign in.

## Database

| Command | Purpose |
| --- | --- |
| `npm run db:migrate` | Applies pending files in `supabase/migrations/` (add `-- --status` to list them). |
| `npm run db:query -- "select ..."` | Runs one SQL statement against the linked database. |
| `npm run db:bootstrap-admin -- <email>` | Promotes an already registered account to super admin. |
| `npm run db:set-sync-secret [-- --generate]` | Registers the SHA-256 hash of `CRON_SECRET` for live SBTE notification sync. |

Migrations `0001`–`0009` cover the schema, guard triggers, RLS, storage buckets and policies,
the SECURITY DEFINER RPCs and the Kerala polytechnic REV2021 seed data; later migrations harden
production policies, add the live SBTE Kerala notification sync (`0013`) and add verified Revision
2021 educational resource ingestion (`20261205000200`, `20261205000210`).

## Live SBTE Kerala notifications

`GET`/`POST /api/notifications/sync` scrapes the official SBTE Kerala Information Corner politely,
deduplicates circulars into `university_notifications`, and updates `/notifications` and global search.
It authenticates scheduled runs with `CRON_SECRET` (stored in Postgres only as a SHA-256 hash) or an
admin session — still no service-role key. See [`docs/LIVE_SBTE_NOTIFICATIONS.md`](docs/LIVE_SBTE_NOTIFICATIONS.md)
for setup, `app_settings` flags, Vercel/GitHub Actions scheduling and troubleshooting.

```bash
npm run db:migrate
npm run db:set-sync-secret -- --generate   # copy CRON_SECRET into .env.local and hosting env
npm run test:sbte                          # unit tests for the scraper and sync orchestration
```

## Automated multi-revision resource ingestion (2015 / 2021 / 2026)

`GET`/`POST /api/ingestion/run`, **Admin Console → Ingestion** and `npm run ingestion` discover,
validate, deduplicate and publish Revision 2015 / 2021 / 2026 official SITTTR syllabi, model
question papers, lab manuals, Revision 2021 board papers and study notes from verified
college sources (NSS Polytechnic Pandalam, WPTC Kayamkulam, POLY PMNA). Live runs use a real
admin session (Storage RLS) — `CRON_SECRET` may only run read-only dry-runs. See
[`docs/RESOURCE_INGESTION.md`](docs/RESOURCE_INGESTION.md) for sources, settings, dry-run and
idempotent test-run steps before going live.

```bash
npm run test:ingestion                                     # 70 offline tests (pdf-lib + mocked Supabase)
npm run ingestion -- --dry-run --source=nss_pandalam --limit=4
POLYHUB_ADMIN_EMAIL=... POLYHUB_ADMIN_PASSWORD=... npm run ingestion -- --limit=2 --force
npm run ingestion -- --check --query="Strength of Materials"
```

## QA

```bash
npm run dev        # in one terminal
npm run qa         # in another
```

The suite drives the real Supabase project and the running server with the same publishable key
the browser uses: anonymous access, sign-up, document analysis, private uploads, RLS and
privilege checks, the approval flow, moderation, search and filters. It removes everything it
creates, including older `qa_` leftovers (`node scripts/qa/run.mjs --keep` keeps the data).

## Before launch

- Turn off `mailer_autoconfirm` in Supabase Auth so sign-ups require email confirmation.
- Set `NEXT_PUBLIC_SITE_URL` to the production origin (used by `robots.txt` and `sitemap.xml`).
- Add the production origin to the Supabase Auth redirect allow-list.
- Set the same environment variables in the hosting provider.
- Set `CRON_SECRET` in the hosting provider (and register its hash with `npm run db:set-sync-secret`)
  so scheduled SBTE notification syncs are authorized. `vercel.json` ships with a Hobby-safe daily
  schedule (`17 1 * * *`); use `.github/workflows/sync-notifications.yml` for 4-hour syncs on Hobby.
