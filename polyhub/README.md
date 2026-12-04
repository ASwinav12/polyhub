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

Migrations `0001`–`0009` cover the schema, guard triggers, RLS, storage buckets and policies,
the SECURITY DEFINER RPCs and the Kerala polytechnic REV2021 seed data.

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
