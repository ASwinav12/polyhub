# SBTE Kerala Curriculum Revision Schemes (2015–2026)

PolyHub supports revision-isolated subjects, resources, deduplication, storage paths,
search/filtering and ingestion across SBTE Kerala / SITTTR curriculum schemes.

Canonical definitions live in `src/lib/revisions.ts`
(`REVISION_SCHEMES`, `REVISION_SCHEME_META`, `parseRevisionScheme`,
`detectExplicitRevisionMarkers`, `branchScopeMatches`, `branchScopeLabel`).

## Scheme facts

| Code | Label | Programme kind | Effective from | Availability |
| --- | --- | --- | --- | --- |
| `2015` | Revision 2015 | Full-time diploma | 2015–16 | Verified SITTTR syllabi + model question papers (`TED (15)`, 100-mark layout). |
| `2019` | Revision 2019 (Part-Time P) | Part-time / evening diploma | 2019–20 | SBTE labels Part-Time admissions from 2019 as *Revision (2019) P*. Follows the 2015 curriculum structure. Seeded as a separate catalog (`is_active`) so Part-Time-labelled documents never pollute full-time 2015. Only PDFs explicitly verified as Part-Time / `Revision (2019) P` are filed here; full-time Rev 2015 PDFs are **never** relabelled as 2019. |
| `2021` | Revision 2021 | Full-time diploma (OBE) | 2021–22 (lateral entry 2022–23) | Default scheme. Verified SITTTR syllabi + MQPs (`TED (21)`, 75-mark OBE layout), board papers (NSS Pandalam, WPTC Kayamkulam) and POLY PMNA notes. |
| `2022` | Revision 2022 (KGCE/KGTE) | Certificate (non-diploma) | 2022 | **Catalog-only.** SITTTR's "Revision 2022" is KGCE/KGTE, not a separate full-time diploma curriculum. Full-time students admitted in 2022–23 study **Revision 2021**. |
| `2026` | Diploma Curriculum Revision 2026 | Full-time diploma | 2026–27 (rolling out, Semesters 1–2 first) | Verified SITTTR syllabi + lab manuals + POLY PMNA notes. Speculative template handbooks (`REV_4` / "3 - 6 months per semester") are rejected. |

Legacy `TED (10)` / `Revision 2010` exam papers found in upstream listings are explicitly
rejected (`wrong_revision`) and never mixed into 2015 or 2021. A 2015 syllabus note such as
*"Remarks based on feedback from students, faculty, industry (revision 2010)"* is **not** a
TED (10) paper — the legacy-header check runs only on exam-style headers (first 400 chars).

## Exact shared-branch scoping (`applicable_branch_ids`)

Many SITTTR courses are shared by 2–4 branches, **not** all branches:

| Revision | Code(s) | Applicable branches |
| --- | --- | --- |
| 2015 / 2019 | `4009` Mini Project | `EC · EE` (CE has its own `4009-c-4009` row) |
| 2015 / 2019 | `5001` Industrial Management & Safety | `EC · EE · ME` |
| 2021 | `2021` / `2029` Engineering Mechanics (+ Lab) | `CE · ME` |
| 2021 | `2031` / `2039` Fundamentals of Electrical & Electronics (+ Lab) | `CT · EC · EE` |
| 2021 | `4009` Mini Project | `CE · EC · EE · ME` (CT has `4006`) |
| 2021 | `5001` Industrial Management and Safety | `EC · EE · ME` |
| 2021 | `6031D` Elective | `EE · ME` |
| 2026 | `1003` / `1004` | `CE · EE · ME` / `CT · EC` |
| 2026 | `2001A` / `2002A` · `2001B` · `2002B` · `2009A` / `2009B` | `CE·ME` · `EC·EE` · `CT·EC·EE` · `CE·EE·ME` · `CT·EC` |

Representation and invariants (migration `20261206080150`):

- Single branch: `branch_id = <uuid>`, `applicable_branch_ids = null`.
- Unrestricted COMMON: `branch_id = null`, `applicable_branch_ids = null`.
- Shared 2–4 branches: `branch_id = null`, `applicable_branch_ids = uuid[]` with
  `cardinality >= 2` (`<table>_applicable_branches_check`), GIN-indexed.
- Read predicate for branch `b`:
  ```sql
  (s.branch_id = b.id OR s.branch_id IS NULL)
  AND (s.applicable_branch_ids IS NULL OR s.applicable_branch_ids @> ARRAY[b.id])
  ```
  PostgREST equivalent in `fetchResources`:
  `branch_id.eq.<uuid>,and(branch_id.is.null,or(applicable_branch_ids.is.null,applicable_branch_ids.cs.{<uuid>}))`
- Classifier (`classify.ts`) rules:
  - Verified multi-branch hint (`hint.branchCodes`, >= 2) matches an **exact** scoped row;
    never falls back to unrestricted COMMON, and is never narrowed by a `(Common to AR / AU / CE / ME …)` header scan.
  - Verified single-branch hint (`hint.branchCode`) is a hard scope check (out-of-scope hint
    never leaks into another branch's row).
  - Among applicable rows: single-branch > scoped shared > unrestricted COMMON.
  - Fuzzy header text only disambiguates multiple rows; it never vetoes a unique code+title+revision match.
- UI shows `Rev 2015` / `Rev 2021` / `Rev 2026` badges and `SHARED · CE · EC · EE · ME`
  badges (detail page lists exact applicable branches) so shared courses never masquerade as all-branch COMMON.

## Database migrations

| Migration | Purpose |
| --- | --- |
| `20261206080000_material_type_syllabus_enum.sql` | Adds `syllabus` and `lab_manual` to `material_type`. |
| `20261206080100_multi_revision_ingestion.sql` | `revision_schemes` table + `revision` FK on subjects, resources, submissions, ingestion items/runs/exclusions; `official_source_url`; `(course_id, revision, semester_id, branch_id, code) UNIQUE NULLS NOT DISTINCT`; revision-aware `resource_ingestion_plan`, `resource_ingestion_commit`, `admin_approve_submission`, `check_duplicate_hash`, `global_search`, `resource_ingestion_status` (`by_revision`). |
| `20261206080150_shared_branch_scopes.sql` | `applicable_branch_ids uuid[]` + check + GIN indexes + RPC propagation & validation. |
| `20261206080200_seed_revision_subjects.sql` | Idempotent seed (generated by `scripts/ingestion/build-revision-seed.mts`) for 2015 (186), 2019 mirror (186), 2021 (225 + 3 retained spans), 2026 (41); deactivates superseded 2021 rows. |

Storage paths are revision-isolated:
- Ingested library files: `materials/<revision>/<year>/<uuid>.pdf`
- Scheme-level documents (rules/handbooks): `schemes/<revision>/<slug>.pdf` via `revision_scheme_documents`

## Pinned upstream manifests (`nandurpm/poly-pmna-pdf-files`)

Every manifest and PDF URL is pinned to an immutable 40-char Git commit and every PDF's
SHA-256 and byte size are verified against the manifest before storage:

| Manifest | Commit |
| --- | --- |
| `manifests/sitttr-2015.json`, `sitttr-2021.json`, `sitttr-2026.json` | `230ee9d3656f4705a3ac62ce7b13f3ac5ce2847e` |
| `manifests/notes-2021.json` | `df3ab97e170997b2e4295f9e5f0b1c01f73b5945` |
| `manifests/notes-2026.json` | `4c664e1f004356304f9e219bf4e1a3c5888276ab` |

## Zero-write full-corpus audit (817 real PDFs, live catalog)

All 817 discovered PDFs were downloaded, SHA-256 checked, text-extracted with `pdfjs-dist`
and verified by `verifyCandidateDocument` + `classifyDocument` with **zero database writes**:

| Revision | Candidates | Publish | Quarantine | Publish breakdown |
| --- | --- | --- | --- | --- |
| 2015 | 284 | **259** | 25 | 181 syllabus · 78 model QP |
| 2021 (SITTTR 354 + notes 105) | 459 | **397** | 62 | 221 syllabus · 98 model QP · 78 notes |
| 2026 (SITTTR 33 + notes 41) | 74* | **67** | 7 | 31 syllabus · 2 lab manuals · 34 notes |
| **Total** | **817** | **723** | **94** | `0` branch_ambiguous · `0` subject_not_in_catalog |

\* SITTTR 2026: all 33 candidates publish (31 syllabus + 2 lab manuals). All 7 Revision 2026
quarantines come from POLY PMNA 2026 notes (dual/conflicting scheme markers or mislabelled headers).

All 94 quarantines are genuine upstream defects, held safely for review:
- **Legacy / wrong scheme** (`wrong_revision`, 63): `TED (10)` / Revision 2010 papers mislinked
  under 2015/2021 codes, 27 POLY PMNA notes carrying both 2021 and 2026 markers on page 1,
  and mislabelled 2026 files.
- **Subject mismatch** (`subject_mismatch`, 25): upstream PDF links whose page-1 header names
  a different course (e.g. 2026 `2001A` notes header `1002`, `2009A` header `1003`; 2015 `3023`
  link serving `3013` Theory of Structures I; `4028` serving `3024` Machine Drawing).
- **Scanned images** (`no_extractable_text`, 5): 2015 `2031` / `2041` / `4021` MQPs, 2021
  `3135` MQP and `1004` notes have < 60 extractable characters. Never guessed from filenames.
- **Low confidence** (`low_confidence`, 1): 2021 `1003` notes lacking course code or scheme on page 1.

## Running ingestion

Dry-run (zero writes) and live execution accept a revision filter:

```bash
# Dry run one revision / source
npm run ingestion -- --dry-run --revision=2015 --source=sitttr_official --limit=8
npm run ingestion -- --dry-run --revision=2026 --limit=8

# Live batch (admin session / CRON auth as configured; max 8 PDFs per batch, 46s budget)
npm run ingestion -- --revision=2015 --source=sitttr_official --limit=8
npm run ingestion -- --revision=2021 --limit=8
npm run ingestion -- --revision=2026 --limit=8
```

Or `POST /api/ingestion/run` with `{ "dryRun": true, "revision": "2015", "limit": 8 }`.
In the Admin panel → Educational resource ingestion, click a revision card or use the
**Revision scheme** selector; per-revision cards show active subjects, live resources,
pending queue items and quarantined items. Batches are idempotent and resumable.
