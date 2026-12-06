import type { CatalogLite, SubjectLite } from "@/lib/analysis/classify";
import { normalizeText } from "@/lib/analysis/classify";
import { extractPdfText } from "@/lib/analysis/extract-text";
import {
  DEFAULT_BATCH_LIMIT,
  INGESTION_SOURCES,
  INGESTION_TIME_BUDGET_MS,
  MAX_BATCH_LIMIT,
  MAX_INGESTION_HTML_BYTES,
  MAX_INGESTION_MANIFEST_BYTES,
  POLY_PMNA_COMMITS_URL,
  type IngestionSourceId,
} from "@/lib/ingestion/config";
import { IngestionFetchError, PoliteFetcher, hasPdfMagic, sha256Hex } from "@/lib/ingestion/fetch";
import type { SyncCaller } from "@/lib/sbte/sync";
import {
  IngestionSourceError,
  parseNssQuestions,
  parsePolyPmnaManifest,
  parseWptcIndex,
  parseWptcSubpage,
  resolvePolyPmnaManifestCommit,
} from "@/lib/ingestion/sources";
import {
  commitItemSchema,
  type CommitItem,
  type IngestionCandidate,
  type IngestionMode,
  type ProcessedItemResult,
} from "@/lib/ingestion/shared";
import { verifyCandidateDocument } from "@/lib/ingestion/verify";

export const INGESTION_PARSER_VERSION = "2026-12-05.1";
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
  errorCode?: string;
  errorMessage?: string;
};

type PlanRow = {
  id: string | null;
  ingestion_source: IngestionSourceId;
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
    selectActive(supabase, "subjects", "id, code, name, course_id, branch_id, semester_id"),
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

/** Keeps discovery focused on Sem 1–6 CT/ME/EE/EC/CE + common subjects. */
export function inScopeSubjects(catalog: CatalogLite, courseId: string): SubjectLite[] {
  const targetBranchIds = new Set(
    catalog.branches.filter((b) => b.course_id === courseId && TARGET_BRANCH_CODES.has(b.code.toUpperCase())).map((b) => b.id),
  );
  return catalog.subjects.filter(
    (s) => s.course_id === courseId && (s.branch_id === null || targetBranchIds.has(s.branch_id)),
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
    sourceUrl: row.source_url,
    indexUrl: row.source_index_url?.trim() || INGESTION_SOURCES[row.ingestion_source].indexUrl,
    fileName: row.file_name?.trim() ? row.file_name.slice(0, 240) : fallbackName,
    sourceLabel: row.source_label ?? "",
    hint: row.hint ?? {},
    expectedSha256: row.expected_sha256 || null,
  };
}

async function discoverFromSources(options: {
  sources: IngestionSourceId[];
  fetcher: PoliteFetcher;
  catalog: CatalogLite;
  courseId: string;
  isDeadlineExceeded: () => boolean;
}): Promise<{ candidates: IngestionCandidate[]; stats: SourceStat[] }> {
  const { sources, fetcher, catalog, courseId, isDeadlineExceeded } = options;
  const scoped = inScopeSubjects(catalog, courseId);
  const catalogCodes = new Set(scoped.map((s) => s.code.toUpperCase()));
  const candidates: IngestionCandidate[] = [];
  const seenUrls = new Set<string>();
  const stats: SourceStat[] = [];

  const pushCandidates = (incoming: IngestionCandidate[]) => {
    let outOfScope = 0;
    for (const candidate of incoming) {
      if (seenUrls.has(candidate.sourceUrl)) continue;
      seenUrls.add(candidate.sourceUrl);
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
        const { html } = await fetcher.fetchHtml(config.indexUrl, source, MAX_INGESTION_HTML_BYTES);
        const parsed = parseNssQuestions(html, config.indexUrl);
        const outOfScope = pushCandidates(parsed.candidates);
        stats.push({
          source,
          status: "ok",
          candidates: parsed.candidates.length - outOfScope,
          skippedOffDomain: parsed.skippedOffDomain,
          skippedOutOfScope: outOfScope,
        });
      } else if (source === "polypmna_notes") {
        const commits = await fetcher.fetchJson(POLY_PMNA_COMMITS_URL, source, MAX_INGESTION_MANIFEST_BYTES);
        const pdfRepoCommit = resolvePolyPmnaManifestCommit(commits);
        const manifest = await fetcher.fetchJson(config.indexUrl, source, MAX_INGESTION_MANIFEST_BYTES);
        const parsed = parsePolyPmnaManifest(manifest, catalogCodes, config.indexUrl, pdfRepoCommit);
        const outOfScope = pushCandidates(parsed.candidates);
        stats.push({
          source,
          status: "ok",
          candidates: parsed.candidates.length - outOfScope,
          skippedOffDomain: parsed.skippedOffDomain,
          skippedWrongRevision: parsed.skippedWrongRevision,
          skippedOutOfScope: outOfScope,
        });
      } else {
        const { html } = await fetcher.fetchHtml(config.indexUrl, source, MAX_INGESTION_HTML_BYTES);
        const index = parseWptcIndex(html, config.indexUrl);
        let fetched = 0;
        let deferred = 0;
        let offDomain = index.skippedOffDomain;
        let wrongRevision = index.skippedWrongRevision;
        let outOfScope = 0;
        for (const subpageUrl of index.subpageUrls) {
          if (fetched > 0 && isDeadlineExceeded()) {
            deferred += 1;
            continue;
          }
          try {
            const sub = await fetcher.fetchHtml(subpageUrl, source, MAX_INGESTION_HTML_BYTES);
            const parsed = parseWptcSubpage(sub.html, subpageUrl);
            fetched += 1;
            offDomain += parsed.skippedOffDomain;
            wrongRevision += parsed.skippedWrongRevision;
            outOfScope += pushCandidates(parsed.candidates);
          } catch {
            // A single broken sub-page (e.g. Google-Drive-only listing) must not
            // poison the other sittings.
            deferred += 1;
          }
        }
        stats.push({
          source,
          status: deferred > 0 && fetched === 0 ? "failed" : deferred > 0 ? "deferred" : "ok",
          candidates: candidates.filter((c) => c.source === source).length,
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

export type ExecuteIngestionOptions = {
  supabase: IngestionSupabaseClient;
  caller: SyncCaller;
  dryRun?: boolean;
  source?: IngestionSourceId | null;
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
  const limit = Math.min(MAX_BATCH_LIMIT, Math.max(1, Math.floor(options.limit ?? DEFAULT_BATCH_LIMIT)));
  const fetcher = options.fetcher ?? new PoliteFetcher();
  const isDeadlineExceeded = () => now() - startedMs >= timeBudgetMs;

  const loaded =
    options.catalogOverride ??
    (await loadIngestionCatalog(supabase));
  if ("error" in loaded && loaded.error) {
    return jsonResult(500, { status: "error", error: "catalog_unavailable", message: loaded.error });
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
    const result = await discoverFromSources({
      sources,
      fetcher,
      catalog,
      courseId,
      isDeadlineExceeded,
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
            discovered_count: 0,
            error_code: failedStats[0].errorCode ?? "discovery_failed",
            error_message: failedStats.map((s) => `${s.source}: ${s.errorMessage}`).join(" | ").slice(0, 500),
            details: { parser_version: INGESTION_PARSER_VERSION, sources: sourceStats },
          },
          p_sync_secret: syncSecret,
        });
      }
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

  const planRpc = await supabase.rpc("resource_ingestion_plan", {
    p_candidates: discovered,
    p_limit: limit,
    p_dry_run: dryRun,
    p_force: force,
    p_sync_secret: syncSecret,
  });
  if (planRpc.error) {
    if (isMissingIngestionMigration(planRpc.error)) return missingMigrationResult();
    return jsonResult(500, { status: "error", error: "plan_failed", message: planRpc.error.message });
  }
  const plan = (planRpc.data ?? { status: "error" }) as PlanResponse;

  if (plan.status === "locked") {
    return jsonResult(409, { status: "locked", message: "Another ingestion run holds the database lock. Try again shortly." });
  }
  if (plan.status === "disabled") {
    return jsonResult(200, { status: "disabled", message: "Resource ingestion is paused." });
  }
  if (plan.error === "admin_session_required") {
    return jsonResult(403, {
      status: "error",
      error: "admin_session_required",
      message:
        plan.message ??
        "Live PDF publishing requires an admin session (storage RLS allows admin JWTs only; no service-role key is used). Use POLYHUB_ADMIN_EMAIL/POLYHUB_ADMIN_PASSWORD with the CLI, the Admin console, or --dry-run.",
    });
  }
  if (plan.status !== "ok") {
    return jsonResult(500, { status: "error", error: "plan_rejected", message: plan.message ?? "Plan was rejected." });
  }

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
        : `${new Date(now()).getUTCFullYear()}/${fileId}.pdf`;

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
    return jsonResult(200, {
      status: "dry_run",
      dryRun: true,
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

  return jsonResult(200, {
    status: commit.status,
    dryRun: false,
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
    remaining: commit.remaining ?? 0,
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
      "Apply supabase/migrations/20261205000200_resource_ingestion.sql and 20261205000210_ingestion_allowlist_hardening.sql before running resource ingestion.",
  });
}

function jsonResult(httpStatus: number, body: Record<string, unknown>): IngestionHttpResult {
  return { httpStatus, body };
}
