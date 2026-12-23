import type { CatalogLite, SubjectLite } from "@/lib/analysis/classify";
import { normalizeText } from "@/lib/analysis/classify";
import { extractPdfText } from "@/lib/analysis/extract-text";
import {
  DEFAULT_BATCH_LIMIT,
  INGESTION_PLAN_CHUNK_SIZE,
  INGESTION_SOURCES,
  INGESTION_TIME_BUDGET_MS,
  MAX_BATCH_LIMIT,
  batchLimitForSource,
  MAX_INGESTION_HTML_BYTES,
  MAX_INGESTION_MANIFEST_BYTES,
  VERIFIED_MANIFEST_FALLBACK_COMMITS,
  polyPmnaCommitsUrl,
  polyPmnaContentsUrl,
  polyPmnaNotesManifestPath,
  polyPmnaRawManifestUrl,
  polyPmnaSitttrManifestPath,
  type IngestionSourceId,
} from "@/lib/ingestion/config";
import { IngestionFetchError, PoliteFetcher, hasPdfMagic, sha256Hex } from "@/lib/ingestion/fetch";
import type { SyncCaller } from "@/lib/sbte/sync";
import {
  IngestionSourceError,
  parseNssQuestions,
  parsePolyPmnaNotesManifest,
  parseSitttrManifest,
  parseWptcIndex,
  parseWptcSubpage,
  resolvePolyPmnaManifestCommit,
  type SitttrSchemeDocument,
} from "@/lib/ingestion/sources";
import {
  candidateRevision,
  commitItemSchema,
  type CommitItem,
  type IngestionCandidate,
  type IngestionMode,
  type ProcessedItemResult,
} from "@/lib/ingestion/shared";
import {
  DEFAULT_REVISION,
  MIRRORED_DIPLOMA_REVISIONS,
  NOTES_REVISIONS,
  REVISION_SCHEMES,
  type RevisionScheme,
} from "@/lib/revisions";
import { verifyCandidateDocument } from "@/lib/ingestion/verify";

export const INGESTION_PARSER_VERSION = "2026-12-06.6";
export const TARGET_BRANCH_CODES = new Set(["CT", "ME", "EE", "EC", "CE"]);

export interface IngestionSupabaseClient {
  auth: {
    getUser(): Promise<{ data: { user: { id: string } | null } }>;
  };
  rpc(
    fn: string,
    args?: Record<string, unknown>,
  ): Promise<{ data: unknown; error: { code?: string; message: string } | null }>;
  from(table: string): unknown;
  storage: {
    from(bucket: string): {
      upload(
        path: string,
        body: Uint8Array,
        options?: { contentType?: string; upsert?: boolean; cacheControl?: string },
      ): Promise<{ error: { message: string } | null }>;
      remove(paths: string[]): Promise<{ error: { message: string } | null }>;
    };
  };
}

export type IngestionHttpResult = {
  httpStatus: number;
  body: Record<string, unknown>;
};

export type SourceStat = {
  source: IngestionSourceId;
  status: "ok" | "failed" | "deferred";
  candidates: number;
  subpagesFetched?: number;
  subpagesDeferred?: number;
  skippedOffDomain?: number;
  skippedWrongRevision?: number;
  skippedOutOfScope?: number;
  skippedNoOfficialSyllabus?: number;
  byRevision?: Partial<Record<RevisionScheme, number>>;
  schemeDocuments?: SitttrSchemeDocument[];
  errorCode?: string;
  errorMessage?: string;
};

type PlanRow = {
  id: string | null;
  ingestion_source: IngestionSourceId;
  revision?: RevisionScheme | null;
  official_source_url?: string | null;
  source_url: string;
  source_index_url: string | null;
  source_label: string | null;
  file_name: string | null;
  hint: IngestionCandidate["hint"] | null;
  expected_sha256: string | null;
};

type PlanResponse = {
  status: string;
  error?: string;
  message?: string;
  mode?: IngestionMode;
  registered?: number;
  already_known?: number;
  excluded?: number;
  invalid?: number;
  pending?: PlanRow[];
  counts?: Record<string, number>;
};

type CommitResponse = {
  status: string;
  run_id?: string;
  mode?: IngestionMode;
  inserted?: number;
  queued?: number;
  duplicate?: number;
  quarantined?: number;
  excluded?: number;
  failed?: number;
  remaining?: number;
  results?: {
    source_url: string;
    outcome: string;
    kind?: string;
    resource_id?: string;
    submission_id?: string;
    reason?: string;
  }[];
};

function isMissingIngestionMigration(error: { code?: string; message: string }) {
  return (
    error.code === "PGRST202" ||
    error.code === "42883" ||
    error.message.includes("resource_ingestion_plan") ||
    error.message.includes("resource_ingestion_commit") ||
    error.message.includes("resource_ingestion_status")
  );
}

type ActiveRowsResult = { data: unknown[] | null; error: { message: string } | null };

function selectActive(supabase: IngestionSupabaseClient, table: string, columns: string): PromiseLike<ActiveRowsResult> {
  return (
    supabase.from(table) as {
      select(cols: string): { eq(col: string, value: boolean): PromiseLike<ActiveRowsResult> };
    }
  )
    .select(columns)
    .eq("is_active", true);
}

export async function loadIngestionCatalog(supabase: IngestionSupabaseClient): Promise<{
  catalog: CatalogLite;
  courseId: string;
  error?: string;
}> {
  const [courses, branches, semesters, subjects] = await Promise.all([
    selectActive(supabase, "courses", "id, name, slug"),
    selectActive(supabase, "branches", "id, name, code, course_id"),
    selectActive(supabase, "semesters", "id, number, course_id"),
    selectActive(supabase, "subjects", "id, code, name, course_id, branch_id, applicable_branch_ids, semester_id, revision"),
  ]);

  for (const result of [courses, branches, semesters, subjects]) {
    if (result.error) {
      return { catalog: { courses: [], branches: [], semesters: [], subjects: [] }, courseId: "", error: result.error.message };
    }
  }

  const catalog = {
    courses: courses.data ?? [],
    branches: branches.data ?? [],
    semesters: semesters.data ?? [],
    subjects: subjects.data ?? [],
  } as unknown as CatalogLite;

  const courseId =
    catalog.courses.find((c) => c.slug === "diploma-engineering-technology")?.id ?? catalog.courses[0]?.id ?? "";
  if (!courseId) return { catalog, courseId: "", error: "No active course in the catalog." };
  return { catalog, courseId };
}

function titleTokenSet(value: string): Set<string> {
  return new Set(
    normalizeText(value)
      .split(" ")
      .filter((t) => t.length > 2 && !["and", "the", "for", "with"].includes(t))
      .map((t) => (t.length > 4 && !t.endsWith("ss") && t.endsWith("s") ? t.slice(0, -1) : t)),
  );
}

/** Keeps discovery focused on Sem 1–6 CT/ME/EE/EC/CE + common subjects (optionally one revision). */
export function inScopeSubjects(
  catalog: CatalogLite,
  courseId: string,
  revision?: RevisionScheme | null,
): SubjectLite[] {
  const targetBranchIds = new Set(
    catalog.branches.filter((b) => b.course_id === courseId && TARGET_BRANCH_CODES.has(b.code.toUpperCase())).map((b) => b.id),
  );
  return catalog.subjects.filter(
    (s) =>
      s.course_id === courseId &&
      (s.branch_id === null || targetBranchIds.has(s.branch_id)) &&
      (!revision || (s.revision ?? DEFAULT_REVISION) === revision),
  );
}

function isCandidateInScope(candidate: IngestionCandidate, scoped: SubjectLite[]): boolean {
  const code = candidate.hint.subjectCode?.toUpperCase();
  if (code && scoped.some((s) => s.code.toUpperCase() === code)) return true;
  const labelTokens = titleTokenSet(candidate.sourceLabel.replace(/\([A-Za-z]{3}\s*\d{4}\)/g, " "));
  if (labelTokens.size === 0) return Boolean(!code);
  for (const subject of scoped) {
    const expected = titleTokenSet(subject.name);
    if (expected.size === 0) continue;
    const hits = [...expected].filter((t) => labelTokens.has(t)).length;
    if (hits / expected.size >= 0.8) return true;
  }
  return false;
}

function rowToCandidate(row: PlanRow): IngestionCandidate {
  let fallbackName = "document.pdf";
  try {
    const segment = new URL(row.source_url).pathname.split("/").pop() ?? "";
    fallbackName = (decodeURIComponent(segment) || "document.pdf").slice(0, 240);
  } catch {
    // Keep default fallback for malformed URLs (SQL already allowlists them).
  }
  return {
    source: row.ingestion_source,
    revision: row.revision ?? candidateRevision({ hint: row.hint ?? {} }),
    officialSourceUrl: row.official_source_url ?? null,
    sourceUrl: row.source_url,
    indexUrl: row.source_index_url?.trim() || INGESTION_SOURCES[row.ingestion_source].indexUrl,
    fileName: row.file_name?.trim() ? row.file_name.slice(0, 240) : fallbackName,
    sourceLabel: row.source_label ?? "",
    hint: row.hint ?? {},
    expectedSha256: row.expected_sha256 || null,
  };
}

async function loadKnownIngestionUrls(supabase: IngestionSupabaseClient): Promise<Set<string>> {
  // Already-queued URLs (any status) must not be re-discovered: college
  // listings re-list the same PDFs under several department folders, and
  // re-registering them every batch wastes downloads before the hash check.
  // Best-effort only — a failed/RLS-blocked read falls back to the old
  // behaviour (plan's on-conflict handling still dedupes by URL).
  try {
    const builder = supabase.from("resource_ingestion_items") as unknown as {
      select: (columns: string) => {
        limit: (n: number) => Promise<{ data: { source_url: string }[] | null; error: unknown }>;
      };
    };
    const { data, error } = await builder.select("source_url").limit(5000);
    if (error || !Array.isArray(data)) return new Set();
    return new Set(data.map((row) => row.source_url).filter(Boolean));
  } catch {
    return new Set();
  }
}

export async function discoverFromSources(options: {
  sources: IngestionSourceId[];
  fetcher: PoliteFetcher;
  catalog: CatalogLite;
  courseId: string;
  revision?: RevisionScheme | null;
  isDeadlineExceeded: () => boolean;
  /** URLs already present in the durable queue — skip without re-fetching. */
  knownUrls?: ReadonlySet<string>;
}): Promise<{ candidates: IngestionCandidate[]; stats: SourceStat[] }> {
  const { sources, fetcher, catalog, courseId, revision, isDeadlineExceeded, knownUrls } = options;
  const scopedAll = inScopeSubjects(catalog, courseId);
  const candidates: IngestionCandidate[] = [];
  const seenUrls = new Set<string>();
  const seenSittings = new Set<string>();
  const stats: SourceStat[] = [];

  const pushCandidates = (incoming: IngestionCandidate[]) => {
    let outOfScope = 0;
    for (const candidate of incoming) {
      if (seenUrls.has(candidate.sourceUrl)) continue;
      seenUrls.add(candidate.sourceUrl);
      if (knownUrls?.has(candidate.sourceUrl)) continue;
      // NSS/WPTC list the same sitting under several department folders
      // (identical bytes, different URL). A regular paper is identified by
      // code + sitting, so keep only the first listing; model papers are
      // excluded because Set 1 / Set 2 are distinct documents.
      const sittingKey =
        candidate.hint.subjectCode && candidate.hint.sessionMonth && candidate.hint.sessionYear && candidate.hint.examType === "regular"
          ? `${candidate.source}|${candidate.hint.subjectCode.toUpperCase()}|${candidate.hint.sessionMonth}|${candidate.hint.sessionYear}`
          : null;
      if (sittingKey) {
        if (seenSittings.has(sittingKey)) continue;
        seenSittings.add(sittingKey);
      }
      const rev = candidateRevision(candidate);
      if (revision && rev !== revision) {
        outOfScope += 1;
        continue;
      }
      const scoped = scopedAll.filter((s) => (s.revision ?? DEFAULT_REVISION) === rev);
      if (!isCandidateInScope(candidate, scoped)) {
        outOfScope += 1;
        continue;
      }
      candidates.push(candidate);
    }
    return outOfScope;
  };

  for (const source of sources) {
    const config = INGESTION_SOURCES[source];
    try {
      if (source === "nss_pandalam") {
        if (revision && revision !== DEFAULT_REVISION) {
          stats.push({
            source,
            status: "ok",
            candidates: 0,
            errorMessage: `NSS Pandalam listing verified for Revision 2021 only; skipped for Revision ${revision}.`,
          });
          continue;
        }
        const { html } = await fetcher.fetchHtml(config.indexUrl, source, MAX_INGESTION_HTML_BYTES);
        const parsed = parseNssQuestions(html, config.indexUrl);
        const outOfScope = pushCandidates(parsed.candidates);
        stats.push({
          source,
          status: "ok",
          candidates: parsed.candidates.length - outOfScope,
          byRevision: { "2021": parsed.candidates.length - outOfScope },
          skippedOffDomain: parsed.skippedOffDomain,
          skippedOutOfScope: outOfScope,
        });
      } else if (source === "polypmna_notes" || source === "sitttr_official") {
        const available = source === "polypmna_notes" ? NOTES_REVISIONS : MIRRORED_DIPLOMA_REVISIONS;
        const revisions = (
          revision ? (available.includes(revision as never) ? [revision] : []) : available
        ) as RevisionScheme[];
        if (revisions.length === 0) {
          stats.push({
            source,
            status: "ok",
            candidates: 0,
            errorMessage: `No verified ${config.label} manifest exists for Revision ${revision} (never substitutes another scheme).`,
          });
          continue;
        }
        // Independent manifest lookups are fetched concurrently; each manifest
        // resolves its own immutable PDF-repo commit pin.
        const settled = await Promise.all(
          revisions.map(async (rev) => {
            const manifestPath =
              source === "polypmna_notes" ? polyPmnaNotesManifestPath(rev) : polyPmnaSitttrManifestPath(rev);
            let pdfRepoCommit: string;
            try {
              const commits = await fetcher.fetchJson(
                polyPmnaCommitsUrl(manifestPath),
                source,
                MAX_INGESTION_MANIFEST_BYTES,
              );
              pdfRepoCommit = resolvePolyPmnaManifestCommit(commits);
            } catch (err) {
              const fallback = VERIFIED_MANIFEST_FALLBACK_COMMITS[manifestPath];
              const rateLimitedOrUnreachable =
                err instanceof IngestionFetchError &&
                (err.httpStatus === 403 ||
                  err.httpStatus === 429 ||
                  ["upstream_timeout", "upstream_unreachable"].includes(err.code));
              if (!fallback || !rateLimitedOrUnreachable) throw err;
              pdfRepoCommit = fallback;
            }
            const indexUrl = polyPmnaContentsUrl(manifestPath);
            // Read manifest bytes from the immutable raw CDN URL rather than the
            // rate-limited api.github.com/contents endpoint (also avoids base64).
            const manifest = await fetcher.fetchJson(
              polyPmnaRawManifestUrl(manifestPath, pdfRepoCommit),
              source,
              MAX_INGESTION_MANIFEST_BYTES,
            );
            if (source === "polypmna_notes") {
              const codes = new Set(
                inScopeSubjects(catalog, courseId, rev).map((subj) => subj.code.toUpperCase()),
              );
              return { rev, indexUrl, parsed: parsePolyPmnaNotesManifest(manifest, rev, codes, indexUrl, pdfRepoCommit) };
            }
            return {
              rev,
              indexUrl,
              parsed: parseSitttrManifest(manifest, rev as (typeof MIRRORED_DIPLOMA_REVISIONS)[number], {
                catalog,
                courseId,
                targetBranchCodes: TARGET_BRANCH_CODES,
                pdfRepoCommit,
                indexUrl,
              }),
            };
          }),
        );
        let total = 0;
        let offDomain = 0;
        let wrongRevision = 0;
        let outOfScope = 0;
        let noSyllabus = 0;
        const byRevision: Partial<Record<RevisionScheme, number>> = {};
        const schemeDocuments: SitttrSchemeDocument[] = [];
        for (const { rev, parsed } of settled) {
          const skipped = pushCandidates(parsed.candidates);
          const accepted = parsed.candidates.length - skipped;
          byRevision[rev] = accepted;
          total += accepted;
          offDomain += parsed.skippedOffDomain;
          wrongRevision += parsed.skippedWrongRevision;
          outOfScope += skipped;
          noSyllabus += parsed.skippedNoOfficialSyllabus ?? 0;
          if (parsed.schemeDocuments) schemeDocuments.push(...parsed.schemeDocuments);
        }
        stats.push({
          source,
          status: "ok",
          candidates: total,
          byRevision,
          skippedOffDomain: offDomain,
          skippedWrongRevision: wrongRevision,
          skippedOutOfScope: outOfScope,
          skippedNoOfficialSyllabus: noSyllabus,
          ...(schemeDocuments.length > 0 ? { schemeDocuments } : {}),
        });
      } else {
        if (revision && revision !== DEFAULT_REVISION) {
          stats.push({
            source,
            status: "ok",
            candidates: 0,
            errorMessage: `WPTC Kayamkulam listing verified for Revision 2021 only; skipped for Revision ${revision}.`,
          });
          continue;
        }
        const { html } = await fetcher.fetchHtml(config.indexUrl, source, MAX_INGESTION_HTML_BYTES);
        const index = parseWptcIndex(html, config.indexUrl);
        let fetched = 0;
        let deferred = 0;
        let offDomain = index.skippedOffDomain;
        let wrongRevision = index.skippedWrongRevision;
        let outOfScope = 0;
        // WPTC has 5 sitting sub-pages at a 10s crawl delay: fetching them all
        // costs ~50s before any PDF is downloaded, which starved the 46s
        // budget and 504'd the request. Fetch only the sub-pages that yield
        // NEW candidates (at most 2 productive ones per batch); already-known
        // sub-pages are skipped by knownUrls, so the window advances on its
        // own as the queue drains. Unfetched sub-pages are reported as
        // deferred and the response floors `remaining` at 1, so the
        // exhaustive loop never declares this step drained early.
        let productiveSubpages = 0;
        for (const subpageUrl of index.subpageUrls) {
          if (fetched > 0 && isDeadlineExceeded()) {
            deferred += 1;
            continue;
          }
          if (productiveSubpages >= 2) {
            deferred += 1;
            continue;
          }
          try {
            const sub = await fetcher.fetchHtml(subpageUrl, source, MAX_INGESTION_HTML_BYTES);
            const parsed = parseWptcSubpage(sub.html, subpageUrl);
            fetched += 1;
            offDomain += parsed.skippedOffDomain;
            wrongRevision += parsed.skippedWrongRevision;
            const before = candidates.length;
            outOfScope += pushCandidates(parsed.candidates);
            if (candidates.length > before) productiveSubpages += 1;
          } catch {
            // A single broken sub-page (e.g. Google-Drive-only listing) must not
            // poison the other sittings.
            deferred += 1;
          }
        }
        const accepted = candidates.filter((c) => c.source === source).length;
        stats.push({
          source,
          status: deferred > 0 && fetched === 0 ? "failed" : deferred > 0 ? "deferred" : "ok",
          candidates: accepted,
          byRevision: { "2021": accepted },
          subpagesFetched: fetched,
          subpagesDeferred: deferred,
          skippedOffDomain: offDomain,
          skippedWrongRevision: wrongRevision,
          skippedOutOfScope: outOfScope,
        });
      }
    } catch (error) {
      const code =
        error instanceof IngestionSourceError || error instanceof IngestionFetchError ? error.code : "discovery_error";
      stats.push({
        source,
        status: "failed",
        candidates: 0,
        errorCode: code,
        errorMessage: error instanceof Error ? error.message : "Source discovery failed.",
      });
    }
  }

  return { candidates, stats };
}

type RevisionRollup = Record<RevisionScheme, { discovered: number; publish: number; duplicate: number; quarantined: number; failed: number }>;

function emptyRevisionRollup(): RevisionRollup {
  return Object.fromEntries(
    REVISION_SCHEMES.map((rev) => [rev, { discovered: 0, publish: 0, duplicate: 0, quarantined: 0, failed: 0 }]),
  ) as RevisionRollup;
}

function summarizeByRevision(
  discovered: IngestionCandidate[],
  results: ProcessedItemResult[],
  sourceStats: SourceStat[],
): { rollup: RevisionRollup; skippedNoOfficialSyllabus: number; skippedCrossRevisionEntries: number } {
  const rollup = emptyRevisionRollup();
  for (const c of discovered) rollup[candidateRevision(c)].discovered += 1;
  for (const r of results) {
    const bucket = rollup[r.resource?.revision ?? candidateRevision(r.candidate)];
    if (r.outcome === "dry_run_publish" || r.outcome === "published" || r.outcome === "queued_review") bucket.publish += 1;
    else if (r.outcome === "dry_run_duplicate" || r.outcome === "duplicate" || r.outcome === "excluded") bucket.duplicate += 1;
    else if (r.outcome === "dry_run_quarantined" || r.outcome === "quarantined") bucket.quarantined += 1;
    else if (r.outcome === "failed") bucket.failed += 1;
  }
  return {
    rollup,
    skippedNoOfficialSyllabus: sourceStats.reduce((sum, s) => sum + (s.skippedNoOfficialSyllabus ?? 0), 0),
    skippedCrossRevisionEntries: sourceStats.reduce((sum, s) => sum + (s.skippedWrongRevision ?? 0), 0),
  };
}

export type ExecuteIngestionOptions = {
  supabase: IngestionSupabaseClient;
  caller: SyncCaller;
  dryRun?: boolean;
  source?: IngestionSourceId | null;
  revision?: RevisionScheme | null;
  limit?: number;
  force?: boolean;
  triggerSource?: "cron" | "admin" | "external" | "cli";
  fetcher?: PoliteFetcher;
  revalidate?: () => void;
  now?: () => number;
  timeBudgetMs?: number;
  /** Test hooks: bypass network discovery / PDF downloads with local fixtures. */
  fixtureCandidates?: IngestionCandidate[];
  pdfLoader?: (candidate: IngestionCandidate) => Promise<Uint8Array>;
  catalogOverride?: { catalog: CatalogLite; courseId: string };
  newId?: () => string;
};

export async function executeResourceIngestion(options: ExecuteIngestionOptions): Promise<IngestionHttpResult> {
  const {
    supabase,
    caller,
    dryRun = false,
    source = null,
    revision = null,
    force = false,
    triggerSource = caller.kind === "admin" ? "admin" : "cron",
    revalidate,
    now = () => Date.now(),
    timeBudgetMs = INGESTION_TIME_BUDGET_MS,
    newId = () => crypto.randomUUID(),
  } = options;
  const startedMs = now();
  const startedAt = new Date(startedMs).toISOString();
  const syncSecret = caller.kind === "cron" ? caller.secret : null;
  // WPTC's 10s crawl delay makes 8-PDF batches impossible inside maxDuration=60;
  // cap it (see INGESTION_SOURCE_BATCH_LIMITS) so every request commits.
  const limit = batchLimitForSource(
    source,
    Math.min(MAX_BATCH_LIMIT, Math.max(1, Math.floor(options.limit ?? DEFAULT_BATCH_LIMIT))),
  );
  const fetcher = options.fetcher ?? new PoliteFetcher();
  const isDeadlineExceeded = () => now() - startedMs >= timeBudgetMs;

  const loaded =
    options.catalogOverride ??
    (await loadIngestionCatalog(supabase));
  const loadError = "error" in loaded && typeof loaded.error === "string" ? loaded.error : undefined;
  if (loadError) {
    if (loadError.includes("revision")) return missingMigrationResult();
    return jsonResult(500, { status: "error", error: "catalog_unavailable", message: loadError });
  }
  const { catalog, courseId } = loaded;

  // Kill switch + cooldown for scheduled runs (manual admin runs use force=true).
  const statusCheck = await supabase.rpc("resource_ingestion_status", { p_sync_secret: syncSecret });
  if (statusCheck.error) {
    if (isMissingIngestionMigration(statusCheck.error)) return missingMigrationResult();
    return jsonResult(500, { status: "error", error: "status_failed", message: statusCheck.error.message });
  }
  const statusData = (statusCheck.data ?? {}) as {
    enabled?: boolean;
    mode?: IngestionMode;
    cooldown_minutes?: number;
    runs?: { started_at?: string; status?: string }[];
  };

  if (!statusData.enabled && !force && triggerSource !== "admin") {
    return jsonResult(200, { status: "disabled", message: "Scheduled resource ingestion is paused in app_settings." });
  }
  if (!dryRun && !force && triggerSource !== "admin") {
    const lastRun = statusData.runs?.find((r) => r.status && r.status !== "locked");
    if (lastRun?.started_at) {
      const elapsedMinutes = (now() - new Date(lastRun.started_at).getTime()) / 60_000;
      const cooldown = statusData.cooldown_minutes ?? 60;
      if (elapsedMinutes >= 0 && elapsedMinutes < cooldown) {
        return jsonResult(200, {
          status: "cooldown",
          message: `Last ingestion run started ${Math.floor(elapsedMinutes)}m ago (cooldown ${cooldown}m).`,
          retryAfterSeconds: Math.ceil((cooldown - elapsedMinutes) * 60),
        });
      }
    }
  }

  let discovered: IngestionCandidate[] = options.fixtureCandidates ?? [];
  let sourceStats: SourceStat[] = [];
  if (!options.fixtureCandidates) {
    const sources = source ? [source] : (Object.keys(INGESTION_SOURCES) as IngestionSourceId[]);
    const knownUrls = await loadKnownIngestionUrls(supabase);
    const result = await discoverFromSources({
      sources,
      fetcher,
      catalog,
      courseId,
      revision,
      isDeadlineExceeded,
      knownUrls,
    });
    discovered = result.candidates;
    sourceStats = result.stats;
  }

  if (discovered.length === 0) {
    const failedStats = sourceStats.filter((s) => s.status === "failed");
    if (failedStats.length > 0) {
      if (!dryRun) {
        await supabase.rpc("resource_ingestion_commit", {
          p_items: [],
          p_run: {
            started_at: startedAt,
            trigger_source: triggerSource,
            source_filter: source,
            revision_filter: revision,
            discovered_count: 0,
            error_code: failedStats[0].errorCode ?? "discovery_failed",
            error_message: failedStats.map((s) => `${s.source}: ${s.errorMessage}`).join(" | ").slice(0, 500),
            details: { parser_version: INGESTION_PARSER_VERSION, sources: sourceStats },
          },
          p_sync_secret: syncSecret,
        });
      }
      // Partial source outages (e.g. a college site blocking automated
      // requests) must NOT discard candidates already discovered from healthy
      // sources such as SITTTR / POLY PMNA. Only bail out when nothing at all
      // was discovered.
      if (sourceStats.every((s) => s.status === "failed")) {
        return jsonResult(dryRun ? 200 : 502, {
          status: dryRun ? "dry_run" : "failed",
          error: failedStats[0].errorCode ?? "discovery_failed",
          message: failedStats.map((s) => `${s.source}: ${s.errorMessage}`).join(" | "),
          discovered: 0,
          sources: sourceStats,
          items: [],
        });
      }
    }
  }

  // Register in bounded chunks so multi-revision discovery (1,000+ candidates)
  // never exceeds SQL JSON limits or statement timeouts. Live runs read the
  // final DB-backed queue; dry runs persist nothing and take the first chunk's
  // unseen preview rows.
  const chunks: IngestionCandidate[][] = [];
  for (let i = 0; i < discovered.length; i += INGESTION_PLAN_CHUNK_SIZE) {
    chunks.push(discovered.slice(i, i + INGESTION_PLAN_CHUNK_SIZE));
  }
  if (chunks.length === 0) chunks.push([]);

  let plan!: PlanResponse;
  let aggregateRegistered = 0;
  let aggregateKnown = 0;
  let aggregateExcluded = 0;
  let aggregateInvalid = 0;
  let previewPending: PlanRow[] | null = null;
  let planMode: IngestionMode | undefined;

  for (const chunk of chunks) {
    const planRpc = await supabase.rpc("resource_ingestion_plan", {
      p_candidates: chunk,
      p_limit: limit,
      p_dry_run: dryRun,
      // CRITICAL: `force` above only bypasses scheduled-run cooldown/kill-switch.
      // SQL `p_force: true` resets EVERY rediscovered 'quarantined'/'failed' row back
      // to 'discovered' (keeping its original created_at). Because all manifest rows
      // share one transaction created_at and the queue orders by (created_at, source_url),
      // the first N quarantined URLs pin the head of the queue forever (0 published,
      // remaining frozen) and bypass the failed attempts<3 cap. Always pass false here;
      // transient 'failed' rows (<3 attempts) are already retried by SQL, and deliberate
      // quarantine retries go through admin_allow_resource_ingestion (audited, per item).
      p_force: false,
      p_sync_secret: syncSecret,
      p_source: source,
      p_revision: revision,
    });
    if (planRpc.error) {
      if (isMissingIngestionMigration(planRpc.error)) return missingMigrationResult();
      return jsonResult(500, { status: "error", error: "plan_failed", message: planRpc.error.message });
    }
    const current = (planRpc.data ?? { status: "error" }) as PlanResponse;
    if (current.status === "locked") {
      return jsonResult(409, { status: "locked", message: "Another ingestion run holds the database lock. Try again shortly." });
    }
    if (current.status === "disabled") {
      return jsonResult(200, { status: "disabled", message: "Resource ingestion is paused." });
    }
    if (current.error === "admin_session_required") {
      return jsonResult(403, {
        status: "error",
        error: "admin_session_required",
        message:
          current.message ??
          "Live PDF publishing requires an admin session (storage RLS allows admin JWTs only; no service-role key is used). Use POLYHUB_ADMIN_EMAIL/POLYHUB_ADMIN_PASSWORD with the CLI, the Admin console, or --dry-run.",
      });
    }
    if (current.status !== "ok") {
      return jsonResult(500, { status: "error", error: "plan_rejected", message: current.message ?? "Plan was rejected." });
    }
    aggregateRegistered += current.registered ?? (dryRun ? chunk.length : 0);
    aggregateKnown += current.already_known ?? 0;
    aggregateExcluded += current.excluded ?? 0;
    aggregateInvalid += current.invalid ?? 0;
    planMode = current.mode ?? planMode;
    if (dryRun) {
      if (!previewPending && (current.pending?.length ?? 0) > 0) previewPending = current.pending ?? [];
    } else {
      previewPending = current.pending ?? [];
    }
    plan = current;
  }
  plan = {
    ...plan,
    registered: aggregateRegistered,
    already_known: aggregateKnown,
    excluded: aggregateExcluded,
    invalid: aggregateInvalid,
    pending: previewPending ?? [],
    mode: planMode,
  };

  const mode: IngestionMode = plan.mode ?? "auto_publish";
  const pending = (plan.pending ?? []).map(rowToCandidate);
  const results: ProcessedItemResult[] = [];
  const commitItems: CommitItem[] = [];
  const uploaded: { sourceUrl: string; bucket: "materials" | "submissions"; path: string }[] = [];
  const seenHashes = new Set<string>();
  const seenDedupKeys = new Set<string>();
  let deferredByBudget = 0;

  for (let index = 0; index < pending.length; index += 1) {
    const candidate = pending[index];
    if (index > 0 && isDeadlineExceeded()) {
      deferredByBudget += 1;
      continue;
    }

    let bytes: Uint8Array;
    let fileHash: string | null = null;
    try {
      if (options.pdfLoader) {
        bytes = await options.pdfLoader(candidate);
        if (candidate.expectedBytes && candidate.expectedBytes > 10 * 1024 * 1024) {
          throw new IngestionFetchError("too_large", "Manifest-declared size exceeds 10 MiB.");
        }
        if (bytes.byteLength === 0) throw new IngestionFetchError("empty_file", "Empty file.");
        if (bytes.byteLength > 10 * 1024 * 1024) throw new IngestionFetchError("too_large", "PDF exceeds 10 MiB.");
        if (!hasPdfMagic(bytes)) throw new IngestionFetchError("not_pdf", "Response failed %PDF magic-byte validation.");
        fileHash = await sha256Hex(bytes);
        if (candidate.expectedSha256 && fileHash !== candidate.expectedSha256.toLowerCase()) {
          throw new IngestionFetchError("hash_mismatch", "SHA-256 does not match the pinned manifest hash.");
        }
      } else {
        const fetched = await fetcher.fetchPdf(candidate);
        bytes = fetched.bytes;
        fileHash = fetched.fileHash;
      }
    } catch (error) {
      const code = error instanceof IngestionFetchError ? error.code : "fetch_failed";
      const deterministic = ["not_pdf", "too_large", "empty_file", "hash_mismatch", "invalid_source_url", "upstream_redirect_blocked"].includes(code);
      const outcome = deterministic ? "quarantined" : "failed";
      const reason = `${code}: ${error instanceof Error ? error.message : "Download failed."}`.slice(0, 500);
      const item: CommitItem = {
        candidate,
        outcome,
        fileHash,
        fileSize: null,
        reason,
        resource: null,
        storageBucket: null,
        storagePath: null,
      };
      commitItems.push(item);
      results.push({
        candidate,
        outcome: dryRun ? (deterministic ? "dry_run_quarantined" : "failed") : outcome,
        fileHash,
        fileSize: null,
        reason,
        resource: null,
      });
      continue;
    }

    let extracted: Awaited<ReturnType<typeof extractPdfText>>;
    try {
      extracted = await extractPdfText(bytes);
    } catch {
      const reason = "unreadable_pdf: PDF could not be parsed (encrypted, corrupt or malformed).";
      commitItems.push({
        candidate,
        outcome: "quarantined",
        fileHash,
        fileSize: bytes.byteLength,
        reason,
        resource: null,
        storageBucket: null,
        storagePath: null,
      });
      results.push({
        candidate,
        outcome: dryRun ? "dry_run_quarantined" : "quarantined",
        fileHash,
        fileSize: bytes.byteLength,
        reason,
        resource: null,
      });
      continue;
    }

    const verified = verifyCandidateDocument({
      candidate,
      text: extracted.text,
      pageCount: extracted.pageCount,
      catalog,
      courseId,
    });

    if (!verified.ok) {
      const reason = `${verified.code}: ${verified.message}`.slice(0, 500);
      commitItems.push({
        candidate,
        outcome: "quarantined",
        fileHash,
        fileSize: bytes.byteLength,
        reason,
        resource: null,
        storageBucket: null,
        storagePath: null,
      });
      results.push({
        candidate,
        outcome: dryRun ? "dry_run_quarantined" : "quarantined",
        fileHash,
        fileSize: bytes.byteLength,
        reason,
        resource: null,
      });
      continue;
    }

    const resource = verified.resource;
    let duplicateReason: string | null = null;
    if (seenHashes.has(fileHash)) duplicateReason = "Identical SHA-256 already processed in this batch.";
    else if (seenDedupKeys.has(resource.dedupKey)) {
      duplicateReason = "Identical subject/exam metadata already processed in this batch.";
    } else {
      // Pre-upload duplicate check against published + pending rows (requires a user JWT).
      const dup = await supabase.rpc("check_duplicate_hash", { p_hash: fileHash });
      if (!dup.error && dup.data) {
        const counts = dup.data as { own_matches?: number; other_matches?: number; published_matches?: number };
        const total = (counts.own_matches ?? 0) + (counts.other_matches ?? 0) + (counts.published_matches ?? 0);
        if (total > 0) duplicateReason = "SHA-256 already exists in the library or moderation queue.";
      }
    }

    seenHashes.add(fileHash);
    seenDedupKeys.add(resource.dedupKey);

    if (duplicateReason) {
      commitItems.push({
        candidate,
        outcome: "duplicate",
        fileHash,
        fileSize: bytes.byteLength,
        reason: duplicateReason,
        resource,
        storageBucket: null,
        storagePath: null,
      });
      results.push({
        candidate,
        outcome: dryRun ? "dry_run_duplicate" : "duplicate",
        fileHash,
        fileSize: bytes.byteLength,
        reason: duplicateReason,
        resource,
      });
      continue;
    }

    if (dryRun) {
      results.push({
        candidate,
        outcome: "dry_run_publish",
        fileHash,
        fileSize: bytes.byteLength,
        reason: mode === "review" ? "Verified; would queue for admin review." : "Verified; would publish.",
        resource,
      });
      continue;
    }

    // Upload under the admin JWT so storage RLS (`is_admin()` / `<uid>/`) holds.
    const fileId = newId();
    const bucket: "materials" | "submissions" = mode === "review" ? "submissions" : "materials";
    const path =
      mode === "review"
        ? `${caller.kind === "admin" ? caller.userId : ""}/${fileId}.pdf`
        : `${resource.revision}/${new Date(now()).getUTCFullYear()}/${fileId}.pdf`;

    const uploadResult = await supabase.storage.from(bucket).upload(path, bytes.slice(), {
      contentType: "application/pdf",
      upsert: false,
      cacheControl: "31536000",
    });
    if (uploadResult.error) {
      const reason = `upload_failed: ${uploadResult.error.message}`.slice(0, 500);
      commitItems.push({
        candidate,
        outcome: "failed",
        fileHash,
        fileSize: bytes.byteLength,
        reason,
        resource,
        storageBucket: null,
        storagePath: null,
      });
      results.push({ candidate, outcome: "failed", fileHash, fileSize: bytes.byteLength, reason, resource });
      continue;
    }

    uploaded.push({ sourceUrl: candidate.sourceUrl, bucket, path });
    commitItems.push({
      candidate,
      outcome: "ready",
      fileHash,
      fileSize: bytes.byteLength,
      reason: null,
      resource,
      storageBucket: bucket,
      storagePath: path,
    });
    results.push({
      candidate,
      outcome: "published", // refined from commit RPC results below
      fileHash,
      fileSize: bytes.byteLength,
      reason: null,
      resource,
      storageBucket: bucket,
      storagePath: path,
    });
  }

  if (dryRun) {
    const summary = {
      wouldPublish: results.filter((r) => r.outcome === "dry_run_publish").length,
      wouldDuplicate: results.filter((r) => r.outcome === "dry_run_duplicate").length,
      wouldQuarantine: results.filter((r) => r.outcome === "dry_run_quarantined").length,
      wouldFail: results.filter((r) => r.outcome === "failed").length,
    };
    const revisionSummary = summarizeByRevision(discovered, results, sourceStats);
    return jsonResult(200, {
      status: "dry_run",
      dryRun: true,
      revision,
      byRevision: revisionSummary.rollup,
      skippedNoOfficialSyllabus: revisionSummary.skippedNoOfficialSyllabus,
      skippedCrossRevisionEntries: revisionSummary.skippedCrossRevisionEntries,
      mode,
      parserVersion: INGESTION_PARSER_VERSION,
      durationMs: now() - startedMs,
      discovered: discovered.length,
      alreadyKnown: plan.already_known ?? 0,
      excluded: plan.excluded ?? 0,
      invalidCandidates: plan.invalid ?? 0,
      outOfScope: sourceStats.reduce((sum, s) => sum + (s.skippedOutOfScope ?? 0), 0),
      remaining: Math.max(0, (plan.counts?.remaining ?? 0) - pending.length + deferredByBudget),
      summary,
      sources: sourceStats,
      counts: plan.counts ?? {},
      items: results,
    });
  }

  // Validate the exact wire payload before handing it to Postgres. Any item
  // rejected locally is surfaced explicitly (and its staged upload cleaned up
  // below via orphanUploads) rather than silently disappearing.
  const validCommitItems: CommitItem[] = [];
  const rejectedClientItems: { sourceUrl: string; reason: string }[] = [];
  for (const item of commitItems) {
    const parsed = commitItemSchema.safeParse(item);
    if (parsed.success) {
      validCommitItems.push(parsed.data as CommitItem);
    } else {
      const reason = `client_validation_failed: ${parsed.error.issues[0]?.path.join(".") ?? "payload"} ${parsed.error.issues[0]?.message ?? "invalid"}`.slice(
        0,
        300,
      );
      rejectedClientItems.push({ sourceUrl: item.candidate.sourceUrl, reason });
      const result = results.find((r) => r.candidate.sourceUrl === item.candidate.sourceUrl);
      if (result) {
        result.outcome = "failed";
        result.reason = reason;
      }
    }
  }

  const failedSources = sourceStats.filter((s) => s.status === "failed");
  const commitRpc = await supabase.rpc("resource_ingestion_commit", {
    p_items: validCommitItems,
    p_run: {
      started_at: startedAt,
      trigger_source: triggerSource,
      source_filter: source,
      revision_filter: revision,
      discovered_count: discovered.length,
      error_code: failedSources.length === sourceStats.length && failedSources.length > 0 ? "all_sources_failed" : null,
      error_message:
        failedSources.length > 0
          ? failedSources.map((s) => `${s.source}: ${s.errorMessage}`).join(" | ").slice(0, 500)
          : null,
      details: {
        parser_version: INGESTION_PARSER_VERSION,
        sources: sourceStats,
        deferred_by_budget: deferredByBudget,
        rejected_client_items: rejectedClientItems,
      },
    },
    p_sync_secret: syncSecret,
  });

  if (commitRpc.error) {
    // Compensating rollback: remove every object uploaded during this batch.
    await removeUploadedObjects(supabase, uploaded);
    if (isMissingIngestionMigration(commitRpc.error)) return missingMigrationResult();
    return jsonResult(500, {
      status: "error",
      error: "commit_failed",
      message: commitRpc.error.message,
      rolledBackUploads: uploaded.length,
    });
  }

  const commit = (commitRpc.data ?? { status: "failed" }) as CommitResponse;
  if (commit.status === "locked") {
    await removeUploadedObjects(supabase, uploaded);
    return jsonResult(409, {
      status: "locked",
      message: "Commit lock was taken by another run; uploaded staging files were rolled back.",
      rolledBackUploads: uploaded.length,
    });
  }

  const outcomeByUrl = new Map((commit.results ?? []).map((r) => [r.source_url, r]));
  const orphanUploads: typeof uploaded = [];
  for (const result of results) {
    const final = outcomeByUrl.get(result.candidate.sourceUrl);
    if (!final) continue;
    result.resourceId = final.resource_id ?? final.submission_id ?? null;
    if (final.outcome === "published") result.outcome = "published";
    else if (final.outcome === "queued_review") result.outcome = "queued_review";
    else if (final.outcome === "duplicate") result.outcome = "duplicate";
    else if (final.outcome === "excluded") result.outcome = "excluded";
    else if (final.outcome === "quarantined") result.outcome = "quarantined";
    else if (final.outcome === "failed") result.outcome = "failed";
    if (final.reason) result.reason = final.reason;
  }
  for (const upload of uploaded) {
    const final = outcomeByUrl.get(upload.sourceUrl)?.outcome;
    if (final !== "published" && final !== "queued_review") orphanUploads.push(upload);
  }
  if (orphanUploads.length > 0) await removeUploadedObjects(supabase, orphanUploads);

  if ((commit.inserted ?? 0) > 0 || (commit.queued ?? 0) > 0) {
    revalidate?.();
  }

  const liveRevisionSummary = summarizeByRevision(discovered, results, sourceStats);
  // A deferred WPTC sub-page means candidates that were never fetched are
  // missing from the queue entirely. Never report remaining=0 (drained)
  // while discovery was incomplete, or the exhaustive loop stops early.
  const discoveryIncomplete = sourceStats.some((s) => (s.subpagesDeferred ?? 0) > 0);
  const remaining = Math.max(commit.remaining ?? 0, discoveryIncomplete ? 1 : 0);
  return jsonResult(200, {
    status: commit.status,
    dryRun: false,
    revision,
    byRevision: liveRevisionSummary.rollup,
    skippedNoOfficialSyllabus: liveRevisionSummary.skippedNoOfficialSyllabus,
    skippedCrossRevisionEntries: liveRevisionSummary.skippedCrossRevisionEntries,
    runId: commit.run_id ?? null,
    mode: commit.mode ?? mode,
    parserVersion: INGESTION_PARSER_VERSION,
    durationMs: now() - startedMs,
    discovered: discovered.length,
    registered: plan.registered ?? 0,
    inserted: commit.inserted ?? 0,
    queued: commit.queued ?? 0,
    duplicate: commit.duplicate ?? 0,
    quarantined: commit.quarantined ?? 0,
    excluded: commit.excluded ?? 0,
    failed: commit.failed ?? 0,
    remaining,
    discoveryIncomplete,
    deferredByBudget,
    cleanedUpUploads: orphanUploads.length,
    clientValidationFailures: rejectedClientItems.length,
    sources: sourceStats,
    items: results,
  });
}

async function removeUploadedObjects(
  supabase: IngestionSupabaseClient,
  uploads: { bucket: "materials" | "submissions"; path: string }[],
) {
  const byBucket = new Map<string, string[]>();
  for (const upload of uploads) {
    const list = byBucket.get(upload.bucket) ?? [];
    list.push(upload.path);
    byBucket.set(upload.bucket, list);
  }
  for (const [bucket, paths] of byBucket) {
    await supabase.storage.from(bucket).remove(paths).catch(() => ({ error: null }));
  }
}

function missingMigrationResult(): IngestionHttpResult {
  return jsonResult(503, {
    status: "error",
    error: "migration_missing",
    message:
      "Apply supabase/migrations/20261205000200_resource_ingestion.sql through 20261206080200_seed_revision_subjects.sql before running multi-revision resource ingestion.",
  });
}

function jsonResult(httpStatus: number, body: Record<string, unknown>): IngestionHttpResult {
  return { httpStatus, body };
}
