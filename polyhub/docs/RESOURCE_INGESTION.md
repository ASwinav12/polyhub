# Verified Multi-Revision Resource Ingestion (2015 / 2021 / 2026)

Automated discovery, download, validation, deduplication and publishing of SBTE Kerala /
SITTTR official syllabi, model question papers and lab manuals (**Revisions 2015, 2021, 2026**),
Revision 2021 board papers and POLY PMNA study notes (**Revisions 2021, 2026**) for
CT, ME, EE, EC, CE + common and exact shared-branch subjects.

See [SBTE_REVISION_SCHEMES.md](./SBTE_REVISION_SCHEMES.md) for scheme facts (including
2019 Part-Time and catalog-only 2022 KGCE/KGTE), shared-branch scope rules and the
817-PDF zero-write audit results.

No Supabase service-role key is used anywhere.

## Pipeline overview

```
Allowlisted index / manifest
  -> discoverFromSources()        layout circuit-breakers, Rev 2015 / Drive / out-of-scope filtered
  -> resource_ingestion_plan()    advisory lock, kill switch, URL allowlist, exclusions, durable queue
  -> PoliteFetcher.fetchPdf()     per-host crawl delay (WPTC 10s), manual redirect allowlist,
                                  20s timeout, 1 retry on 429/408/5xx (Retry-After), streamed 10 MiB cap
  -> %PDF magic bytes + SHA-256   (matches pinned manifest SHA-256 for POLY PMNA)
  -> extractPdfText() (pdfjs)     buffer copied so caller bytes stay intact for hashing/upload
  -> classifyDocument()           subject, branch, semester, material type, exam year/session/type
  -> verifyCandidateDocument()    strict target-revision + first-page title/code/branch/scope verification
  -> in-batch + check_duplicate_hash() pre-upload dedup (SHA-256 AND normalised dedupKey)
  -> storage upload (admin JWT)   materials/<revision>/<year>/<uuid>.pdf  OR  submissions/<adminUid>/<uuid>.pdf
  -> resource_ingestion_commit()  SQL re-validates URL, path, subject FK, exclusions, cross-table dedup;
                                  adopts provenance onto existing rows without changing is_published;
                                  unique partial indexes prevent race duplicates
  -> compensating cleanup         deletes staged objects on commit error, lost lock or race duplicate
  -> revalidatePath()             /materials, /question-papers, /important-questions, /admin, /
```

Published rows carry provenance (`ingestion_source`, `source_url`, `source_index_url`,
`dedup_key`, `synced_at`), appear immediately in `/materials`, `/question-papers`,
`/important-questions`, their detail pages (with a "View original document" source link)
and `global_search`.

## Verified sources

| Source ID | Institution / endpoint | Content | Crawl delay | Notes |
| --- | --- | --- | --- | --- |
| `nss_pandalam` | `https://nsspolytechnic.ac.in/questions.php` → `/pdf/questions/<dept>/*.pdf` | Board papers (Nov 2021–Nov 2025) + model papers | 1.5 s | Circuit-breaks if `< 80` PDFs found. Folder maps to branch (`computer`→CT, etc.). |
| `wptc_kayamkulam` | `https://wptckylm.org/prevQuestions.php` → `/PrintQues.php?ex=...` → `/QP/...` | Rev 2021 board papers | **10 s** (`robots.txt`) | `All-` aggregates, `TED(15)` rows and Google Drive links skipped. Filename typo `4141`→`4041` corrected only on exact first-page title match. |
| `polypmna_notes` | `api.github.com/repos/nandurpm/poly-pmna-pdf-files/commits?path=manifests/notes-2021.json&sha=main&per_page=1` → `.../contents/manifests/notes-2021.json` | Rev 2021 subject handbooks | 0.8 s | Resolves the immutable 40-char **PDF-repo** commit that published the manifest (`manifest.sourceCommit` is the website repo's SHA and 404s on the PDF repo), pins every PDF URL to it, and verifies each file against `expectedSha256`. |

**Rejected upstream endpoints:** SITTTR dynamic `diploma-modelqp-courses-show` /
`diploma-syllabus-course-contents` URLs returned Revision 2015 / Revision 2026 files or HTML error
redirects regardless of query parameters, and `sitttr-2021.json` mixes Rev 2015 links. They are not used.

**Licensing / attribution:** every ingested row attributes its institution in `description`,
`contributor_name` and the detail-page verification card. `nandurpm/poly-pmna-pdf-files` does not
declare an explicit license file (`license: null`); if you want moderator sign-off before notes go
public, set `ingestion.mode = "review"` (see below) or remove that source from `INGESTION_SOURCES`.

## Exact files created / updated

### Created
| Path | Purpose |
| --- | --- |
| `supabase/migrations/20261205000200_resource_ingestion.sql` | Provenance columns + 9 partial unique indexes on 3 catalog tables; `resource_ingestion_runs` / `items` / `exclusions` (admin-read RLS); `app_settings` defaults; `ingestion_url_allowed`, `ingestion_norm_text`; internal submission-cap bypass; `resource_ingestion_status` / `_plan` / `_commit`, `admin_allow_resource_ingestion`; wrapped `admin_moderate_content`, `admin_approve_submission`, `admin_review_submission`. |
| `supabase/migrations/20261205000210_ingestion_allowlist_hardening.sql` | SQL URL allowlist rejects literal/encoded dot-segments and encoded slashes/backslashes. |
| `supabase/migrations/20261206071345_polypmna_commit_allowlist.sql` + `20261206071558_polypmna_commit_allowlist_query_slash.sql` | SQL URL allowlist permits the exact POLY PMNA manifest-commit lookup query on `api.github.com/.../commits`. |
| `src/lib/ingestion/config.ts` | Source configs, host+path allowlist (`toSafeIngestionUrl`), batch/time/byte limits, User-Agent. |
| `src/lib/ingestion/shared.ts` | Zod wire schemas, `INGESTIBLE_MATERIAL_TYPES`, `parseIngestionSettings`, `buildDedupKey`, types. |
| `src/lib/ingestion/sources.ts` | Cheerio/JSON parsers for NSS, WPTC index/subpages, POLY PMNA manifest. |
| `src/lib/ingestion/fetch.ts` | `PoliteFetcher` (crawl delay, manual redirect validation, timeout, retry, streamed cap), `hasPdfMagic`, `sha256Hex`. |
| `src/lib/ingestion/verify.ts` | `verifyCandidateDocument` — strict Rev 2021, title/code/branch/session verification and metadata builder. |
| `src/lib/ingestion/pipeline.ts` | `executeResourceIngestion` orchestrator with time budget, dedup, admin-JWT upload, compensating rollback. |
| `src/app/api/ingestion/run/route.ts` | Node runtime route (`maxDuration = 60`), `GET` + `POST`, auth + zod validation, `no-store`/`nosniff`/`Retry-After`. |
| `src/components/admin/ingestion-panel.tsx` | Admin Console → **Ingestion** tab (status, source/limit pickers, dry-run, live run, per-item results, settings editor, quarantine retry / re-allow, recent runs). |
| `scripts/ingestion/run.mts` | CLI (`npm run ingestion`): dry-run, live admin sign-in, multi-batch loop, `--check` counts + search verification. |
| `src/lib/ingestion/testing.ts` | Test-only real-catalog fixtures + `pdf-lib` PDF generator. |
| `src/lib/analysis/classify.test.ts`, `src/lib/ingestion/{sources,fetch,verify,pipeline}.test.ts` | 49 automated tests (`npm run test:ingestion`). |

### Updated
| Path | Change |
| --- | --- |
| `src/lib/analysis/extract-text.ts` | Copies `bytes` before pdfjs (prevents ArrayBuffer detachment before SHA-256/upload); reads `numPages` before `destroy()`; `try/finally` cleanup. |
| `src/lib/analysis/classify.ts` | `ExamType` + `ClassificationHint` exports, scheme/month-year masking before code scan, singular/plural stemming, handbook-vs-TOC & OBE-rubric detection, multi-branch disambiguation (`branchAmbiguous`). |
| `src/components/admin/admin-console.tsx` | Registers the `ingestion` tab rendering `<AdminIngestionPanel />`. |
| `src/components/resources/resource-detail.tsx` | Shows real source institution, sync date and original-document link for ingested items. |
| `src/lib/database.types.ts` | Synced from live `information_schema` for provenance columns, 3 ingestion tables and 6 RPCs. |
| `package.json` | Adds `ingestion` and `test:ingestion` scripts. |

## Required environment variables

| Variable | Where | Required for |
| --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | `.env.local` / Vercel | All modes |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | `.env.local` / Vercel | All modes |
| `CRON_SECRET` | `.env.local` / Vercel (already hashed in `notification_sync_auth`) | Bearer-authenticated **dry-run** (`?dryRun=1`) and `--check` queue status |
| `POLYHUB_ADMIN_EMAIL` + `POLYHUB_ADMIN_PASSWORD` | Local shell / CI secrets only — **never commit** | Live CLI runs (must belong to a `moderator` or `super_admin`) |
| `INGESTION_USER_AGENT` | Optional | Override `PolyHub-ResourceIngestion/1.0 (+<NEXT_PUBLIC_SITE_URL>)` |

### Why live runs need an admin session (not `CRON_SECRET`)

Supabase Storage RLS allows writes to `materials` only when `public.is_admin()` is true, and to
`submissions` only under `<auth.uid()>/`. Without a service-role key, only a real admin JWT can
upload PDFs. `resource_ingestion_plan` and `resource_ingestion_commit` therefore return
`admin_session_required` (HTTP 403) if a bearer-only caller attempts a non-dry run. Scheduled
`CRON_SECRET` calls are limited to read-only dry-runs / source health checks; live publishing runs
from the **Admin Console → Ingestion** tab or the CLI with an admin account.

## Settings (`app_settings`)

| Key | Default | Meaning |
| --- | --- | --- |
| `ingestion.enabled` | `true` | Kill switch. `false` pauses scheduled runs (admins can still `force`). |
| `ingestion.mode` | `"auto_publish"` | `"auto_publish"` publishes verified PDFs directly into `materials`; `"review"` uploads to `submissions` and queues rows in `student_submissions` for the normal Approve/Reject flow. |
| `ingestion.cooldown_minutes` | `60` | Minimum minutes between non-forced scheduled runs. |
| `ingestion.batch_size` | `4` | PDFs per run (`1`–`8`). A 46 s download budget defers the rest so 60 s invocations always commit cleanly. |

Super admins can edit all four from **Admin Console → Ingestion → Settings**.

## Queue, quarantine & retry semantics

- **`force` / `--force` bypasses only the scheduled cooldown and kill-switch.** It is **never** forwarded as SQL `p_force: true`. Passing `p_force: true` to `resource_ingestion_plan` resets every rediscovered `quarantined`/`failed` row back to `discovered` while keeping its original `created_at`; because the queue is ordered by `(created_at ASC, source_url ASC)`, those rows permanently occupy the front of every batch (0 published, frozen `remaining`) and bypass the 3-attempt failure cap.
- **Transient failures (`failed`):** retried automatically up to `attempts < 3`, then parked (`remaining` / `retryable` exclude them).
- **Deterministic validation failures (`quarantined`):** never retried automatically. Re-allow a specific PDF only from **Admin Console → Ingestion → Quarantined → Allow / retry** (`admin_allow_resource_ingestion`, audited in `moderation_logs`), which resets that single item to `discovered` with `attempts = 0`.
- **Events vs unique rows:** `quarantined_count` per run (and the exhaustive-sync session's `quarantine events` total) counts item outcomes across batches; the dashboard's **Quarantined** card counts unique `resource_ingestion_items` rows (`quarantined + failed`).
- **One sync at a time:** Postgres holds its advisory lock only inside each `plan`/`commit` RPC, not during PDF download/verification. Run exhaustive sync in **one** browser tab only; the panel disables single-batch buttons while exhaustive sync runs and auto-pauses if another tab/CLI commits a run during the session.
- **Verified completion:** exhaustive sync reports **Complete** only after every selected `(source, revision)` step reports `remaining = 0` without stalling or hitting the 250-batch step cap **and** an independent queue read confirms `0` eligible retryable rows.

## Dry-run / preview mode

Dry-run performs discovery, real PDF downloads, text extraction, Rev 2021 verification and
duplicate checks, but **writes nothing** to Storage, catalog tables or the queue.

```bash
# From Admin Console: open /admin -> Ingestion -> "Preview (dry run)"

# HTTP (admin session cookie, or Bearer CRON_SECRET):
curl -H "Authorization: Bearer $CRON_SECRET" \
  "https://<host>/api/ingestion/run?dryRun=1&source=nss_pandalam&limit=4"

# CLI:
npm run ingestion -- --dry-run --source=nss_pandalam --limit=4
npm run ingestion -- --dry-run --json
```

Look at `summary` (`wouldPublish`, `wouldDuplicate`, `wouldQuarantine`, `wouldFail`) and each
item's `resource.dedupKey`, `fileHash`, `confidence` and `reason`.

## Idempotent test-run instructions (before publishing live)

Run this sequence once in `review` mode so nothing reaches students until you approve it:

```bash
# 1. Static + unit/integration checks (no network needed)
npx tsc --noEmit
npm run test:ingestion
npm run test:sbte

# 2. Read-only baseline
npm run ingestion -- --check --query="Communication Skills"

# 3. Dry-run each source (4 PDFs each) and inspect wouldPublish / quarantine reasons
npm run ingestion -- --dry-run --source=nss_pandalam --limit=4
npm run ingestion -- --dry-run --source=polypmna_notes --limit=4
npm run ingestion -- --dry-run --source=wptc_kayamkulam --limit=2

# 4. Switch to review mode in /admin -> Ingestion -> Settings (or SQL below), then run 2 PDFs live:
export POLYHUB_ADMIN_EMAIL="you@example.com"
export POLYHUB_ADMIN_PASSWORD="..."
npm run ingestion -- --limit=2 --source=nss_pandalam --force

# 5. Run the EXACT same command again — inserted=0, duplicate=0, remaining unchanged,
#    and study_materials / previous_year_papers / important_questions counts must NOT grow:
npm run ingestion -- --limit=2 --source=nss_pandalam --force
npm run ingestion -- --check --query="Strength of Materials"

# 6. Approve one item in /admin -> Submissions; verify it appears at its
#    /question-papers/<id> or /materials/<id> page with the source link and in global search.
#    Reject another; confirm it moves to Exclusions and is never re-queued on later runs.

# 7. Once satisfied, switch ingestion.mode to "auto_publish" (optional) and drain in batches:
npm run ingestion -- --source=nss_pandalam --limit=4 --batches=10 --force
```

Equivalent SQL for switching mode (super admin):

```sql
update public.app_settings set value = '"review"'::jsonb where key = 'ingestion.mode';
-- later:
update public.app_settings set value = '"auto_publish"'::jsonb where key = 'ingestion.mode';
```

### Verification queries

```sql
-- Catalog totals and how many came from automated ingestion
select 'papers' as kind, count(*) total, count(ingestion_source) ingested from public.previous_year_papers
union all select 'materials', count(*), count(ingestion_source) from public.study_materials
union all select 'important_questions', count(*), count(ingestion_source) from public.important_questions;

-- Queue breakdown + recent run counters
select status, count(*) from public.resource_ingestion_items group by status order by 2 desc;
select started_at, status, inserted_count, queued_count, duplicate_count, quarantined_count, remaining_count
from public.resource_ingestion_runs order by started_at desc limit 5;

-- Uniqueness checks (all must return 0)
select count(*) from (select file_hash from public.previous_year_papers where file_hash is not null group by 1 having count(*) > 1) d;
select count(*) from (select dedup_key from public.previous_year_papers where dedup_key is not null group by 1 having count(*) > 1) d;
```

## Moderation, exclusions and rollback

- **Delete** an ingested paper/material via `admin_moderate_content(..., 'delete')` → a row is added
  to `resource_ingestion_exclusions` (by URL + hash + dedup key) so scheduled runs never resurrect it.
- **Reject** a review-mode submission → excluded the same way.
- **Hide** sets `is_published = false` without excluding; adopting an existing hidden row never
  flips `is_published` back to `true`.
- **Retry / Allow re-ingest** in the Ingestion tab calls `admin_allow_resource_ingestion`, which
  removes the URL exclusion and resets the queue item to `discovered` (`attempts = 0`).
- **Emergency pause:** set `ingestion.enabled = false`.
- **Crash safety:** if a process dies after uploading but before `resource_ingestion_commit`, the
  object remains unreferenced in Storage; the queue item is still `discovered` and is retried on the
  next run under a fresh UUID path. Failed/locked commits delete their staged uploads immediately.

## Quarantine reason codes

| Code | Meaning |
| --- | --- |
| `not_pdf` / `unreadable_pdf` / `too_large` / `empty_file` / `hash_mismatch` | Failed `%PDF` magic bytes, corrupt/encrypted PDF, `> 10 MiB`, empty body, or SHA-256 differs from pinned manifest. |
| `no_extractable_text` | Likely scanned-image PDF; held rather than guessing from filename. |
| `wrong_revision` | Rev 2015 / `TED(15)`, Rev 2026, pre-Nov-2021 sitting, or no positive Rev 2021 evidence. |
| `subject_not_in_catalog` / `subject_mismatch` | Not an active Rev 2021 catalog subject, or header/code/title disagree. |
| `branch_ambiguous` | Shared course code (e.g. `2021`) without a confirmed programme. |
| `missing_exam_session` | Board month/year or exam type could not be confirmed. |
| `low_confidence` | Classifier confidence `< 0.70` without an exact title match, or missing course code on notes. |
| `layout_changed` | Source HTML/manifest changed shape or yielded too few candidates (circuit breaker). |

## Production execution on Vercel (Hobby, 60s functions, zero service-role key)

1. **Serverless pdf.js worker tracing** (`next.config.ts`): `pdfjs-dist` v4 dynamically
   imports `./pdf.worker.mjs` for its Node fake worker, which `@vercel/nft` cannot
   detect statically. `outputFileTracingIncludes` explicitly bundles
   `node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs` into `/api/ingestion/run`
   and `/api/analyze-document`; without it both routes fail in the Vercel lambda.
2. **GitHub API rate limits**: unauthenticated `api.github.com` is limited to 60
   requests/hour per shared Vercel egress IP. Manifest bytes are therefore fetched
   from `raw.githubusercontent.com/<commit>/manifests/<name>.json` (CDN, immutable,
   no API quota) instead of `/contents/`. If `/commits` returns HTTP 403/429 or a
   transient network error, discovery falls back to
   `VERIFIED_MANIFEST_FALLBACK_COMMITS` (immutable SHAs verified in the 817-PDF
   audit); every PDF is still SHA-256 + size verified. Optionally set `GITHUB_TOKEN`
   (read-only) in Vercel env for 5,000 req/hr — `PoliteFetcher` sends it **only** to
   `api.github.com` and recomputes headers per redirect hop so it can never leak.
3. **Admin-session publishing**: Storage RLS (`polyhub_materials_insert`) requires
   `public.is_admin()`. `CRON_SECRET` can run read-only dry-runs and SBTE
   notification syncs, but can **never** publish PDFs, and no service-role key is
   used anywhere.
4. **One-click Exhaustive production sync** (`/admin` → Educational resource
   ingestion → **Run exhaustive sync**): uses the signed-in admin's own browser
   session to (a) sync live SBTE notifications, then (b) sequentially drain
   `sitttr_official` 2015 → 2021 → 2026, `polypmna_notes` 2021 → 2026, and
   `nss_pandalam` 2021 (plus optional `wptc_kayamkulam` 2021) in 8-PDF batches
   under the 46s budget (`maxDuration = 60`). Each step discovers from a single
   manifest/index so WPTC's 10s robots delay never starves official mirror batches.
   Progress is streamed in the panel, Stop/resume is safe and idempotent, every
   batch calls `revalidatePath` for `/materials`, `/question-papers`,
   `/important-questions`, `/admin` and `/`, and completion refreshes router data.
