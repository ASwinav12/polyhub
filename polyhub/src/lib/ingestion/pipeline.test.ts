import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { SyncCaller } from "@/lib/sbte/sync";
import { VERIFIED_MANIFEST_FALLBACK_COMMITS, batchLimitForSource } from "@/lib/ingestion/config";
import { PoliteFetcher } from "@/lib/ingestion/fetch";
import { executeResourceIngestion, inScopeSubjects, type IngestionSupabaseClient } from "@/lib/ingestion/pipeline";
import type { CommitItem, IngestionCandidate, VerifiedResource } from "@/lib/ingestion/shared";
import {
  BOARD_1001_SUPP_NOV2022,
  BOARD_3021_REG_APR2024,
  BOARD_3132_REG_NOV2023,
  COURSE_ID,
  HANDBOOK_1001,
  HANDBOOK_3132,
  SUBJECT_IDS,
  TEST_CATALOG,
  makePdf,
} from "@/lib/ingestion/testing";

const ADMIN: SyncCaller = { kind: "admin", userId: "34754892-497b-4c07-829e-147365cc2645" };
const NOW = new Date("2026-12-05T12:00:00.000Z").getTime();
const CATALOG_OVERRIDE = { catalog: TEST_CATALOG, courseId: COURSE_ID };

function nssCandidate(fileName: string, code: string, branchCode: string | null = null): IngestionCandidate {
  const folder = branchCode === "ME" ? "mechanical" : branchCode === "CT" ? "computer" : "general";
  return {
    source: "nss_pandalam",
    sourceUrl: `https://nsspolytechnic.ac.in/pdf/questions/${folder}/${fileName}`,
    indexUrl: "https://nsspolytechnic.ac.in/questions.php",
    fileName,
    sourceLabel: `${code} paper`,
    hint: { subjectCode: code, branchCode, materialType: "question_paper" },
  };
}

type StoredPaper = { id: string; source_url: string; file_hash: string; dedup_key: string; is_published: boolean };

function createMockSupabase(initial: { mode?: "auto_publish" | "review"; enabled?: boolean; lastRunAgoMin?: number } = {}) {
  const state = {
    mode: initial.mode ?? ("auto_publish" as "auto_publish" | "review"),
    enabled: initial.enabled ?? true,
    runs: (
      initial.lastRunAgoMin !== undefined
        ? [{ status: "success", started_at: new Date(NOW - initial.lastRunAgoMin * 60_000).toISOString() }]
        : []
    ) as { status: string; started_at: string }[],
    queue: new Map<
      string,
      {
        status: string;
        candidate: IngestionCandidate;
        attempts?: number;
        createdSeq?: number;
        file_hash?: string | null;
        dedup_key?: string | null;
      }
    >(),
    planForceValues: [] as boolean[],
    papers: [] as StoredPaper[],
    uploads: new Map<string, Uint8Array>(),
    removed: [] as string[],
    commitError: null as { message: string; code?: string } | null,
    commitLocked: false,
    raceDuplicateHash: null as string | null,
    emptyPlanFileName: false,
    rpcCalls: [] as string[],
  };
  let planTxSeq = 0;
  const isRetryable = (q: { status: string; attempts?: number }) =>
    q.status === "discovered" || (q.status === "failed" && (q.attempts ?? 0) < 3);
  const retryableRows = (sourceFilter?: unknown, revisionFilter?: unknown) =>
    [...state.queue.values()]
      .filter(isRetryable)
      .filter(
        (q) =>
          (!sourceFilter || q.candidate.source === sourceFilter) &&
          (!revisionFilter || (q.candidate.revision ?? "2021") === revisionFilter),
      )
      .sort(
        (a, b) =>
          (a.createdSeq ?? 0) - (b.createdSeq ?? 0) ||
          (a.candidate.sourceUrl < b.candidate.sourceUrl ? -1 : a.candidate.sourceUrl > b.candidate.sourceUrl ? 1 : 0),
      );

  const client: IngestionSupabaseClient = {
    auth: {
      getUser: async () => ({
        data: { user: ADMIN.kind === "admin" ? { id: ADMIN.userId } : null },
      }),
    },
    from: () => {
      throw new Error("catalogOverride should prevent from() calls in tests");
    },
    storage: {
      from: (bucket: string) => ({
        upload: async (path: string, body: Uint8Array) => {
          const key = `${bucket}/${path}`;
          if (state.uploads.has(key)) return { error: { message: "Duplicate object" } };
          state.uploads.set(key, body);
          return { error: null };
        },
        remove: async (paths: string[]) => {
          for (const p of paths) {
            state.uploads.delete(`${bucket}/${p}`);
            state.removed.push(`${bucket}/${p}`);
          }
          return { error: null };
        },
      }),
    },
    rpc: async (fn: string, args: Record<string, unknown> = {}) => {
      state.rpcCalls.push(fn);
      if (fn === "resource_ingestion_status") {
        return {
          data: { enabled: state.enabled, mode: state.mode, cooldown_minutes: 60, runs: state.runs, caller_is_admin: true },
          error: null,
        };
      }
      if (fn === "check_duplicate_hash") {
        const hash = String(args.p_hash);
        const found = state.papers.some((p) => p.file_hash === hash) ? 1 : 0;
        return { data: { own_matches: 0, other_matches: 0, published_matches: found }, error: null };
      }
      if (fn === "resource_ingestion_plan") {
        const candidates = (args.p_candidates ?? []) as IngestionCandidate[];
        const dryRun = Boolean(args.p_dry_run);
        const forceReset = Boolean(args.p_force);
        state.planForceValues.push(forceReset);
        const limit = Number(args.p_limit ?? 4);
        const txSeq = ++planTxSeq;
        let known = 0;
        for (const c of candidates) {
          const existingPaper = state.papers.find((p) => p.source_url === c.sourceUrl);
          if (existingPaper) {
            known += 1;
            if (!dryRun) state.queue.set(c.sourceUrl, { status: "published", candidate: c });
            continue;
          }
          if (!dryRun) {
            const existingRow = state.queue.get(c.sourceUrl);
            if (!existingRow) {
              state.queue.set(c.sourceUrl, { status: "discovered", candidate: c, attempts: 0, createdSeq: txSeq });
            } else if (forceReset && (existingRow.status === "quarantined" || existingRow.status === "failed")) {
              // Mirrors live SQL: p_force=true resurrects quarantined/failed rows while
              // preserving their original created_at (here createdSeq).
              state.queue.set(c.sourceUrl, { ...existingRow, status: "discovered" });
            }
          }
        }
        const pending: IngestionCandidate[] = dryRun
          ? candidates.filter((c) => !state.papers.some((p) => p.source_url === c.sourceUrl) && !state.queue.has(c.sourceUrl))
          : retryableRows(args.p_source, args.p_revision).map((q) => q.candidate);
        const sliced = pending.slice(0, limit).map((c) => ({
          id: "00000000-0000-4000-8000-000000000001",
          ingestion_source: c.source,
          source_url: c.sourceUrl,
          source_index_url: c.indexUrl,
          source_label: c.sourceLabel,
          file_name: state.emptyPlanFileName ? "" : c.fileName,
          hint: c.hint,
          expected_sha256: c.expectedSha256 ?? null,
        }));
        const remaining = dryRun ? pending.length : retryableRows(args.p_source, args.p_revision).length;
        return {
          data: {
            status: "ok",
            mode: state.mode,
            already_known: known,
            pending: sliced,
            counts: { remaining },
          },
          error: null,
        };
      }
      if (fn === "resource_ingestion_commit") {
        if (state.commitError) return { data: null, error: state.commitError };
        if (state.commitLocked) return { data: { status: "locked" }, error: null };
        const items = (args.p_items ?? []) as CommitItem[];
        let inserted = 0;
        let duplicate = 0;
        let quarantined = 0;
        let failedCount = 0;
        const results: Record<string, unknown>[] = [];
        const bumpAttempts = (url: string) => (state.queue.get(url)?.attempts ?? 0) + 1;
        for (const item of items) {
          const url = item.candidate.sourceUrl;
          if (item.outcome === "quarantined" || item.outcome === "failed") {
            if (item.outcome === "quarantined") quarantined += 1;
            else failedCount += 1;
            state.queue.set(url, {
              ...state.queue.get(url),
              status: item.outcome,
              candidate: item.candidate,
              attempts: bumpAttempts(url),
              file_hash: item.fileHash,
            });
            results.push({ source_url: url, outcome: item.outcome, reason: item.reason });
            continue;
          }
          if (item.outcome === "duplicate") {
            duplicate += 1;
            state.queue.set(url, { ...state.queue.get(url), status: "duplicate", candidate: item.candidate, attempts: bumpAttempts(url) });
            results.push({ source_url: url, outcome: "duplicate" });
            continue;
          }
          const res = item.resource as VerifiedResource;
          const existing = state.papers.find(
            (p) => p.file_hash === item.fileHash || p.dedup_key === res.dedupKey || p.source_url === url,
          );
          if (existing || item.fileHash === state.raceDuplicateHash) {
            duplicate += 1;
            state.queue.set(url, { ...state.queue.get(url), status: "duplicate", candidate: item.candidate, attempts: bumpAttempts(url) });
            results.push({ source_url: url, outcome: "duplicate", resource_id: existing?.id ?? "race-id" });
            continue;
          }
          inserted += 1;
          const id = `paper-${state.papers.length + 1}`;
          state.papers.push({
            id,
            source_url: url,
            file_hash: item.fileHash!,
            dedup_key: res.dedupKey,
            is_published: true,
          });
          state.queue.set(url, {
            ...state.queue.get(url),
            status: state.mode === "review" ? "queued_review" : "published",
            candidate: item.candidate,
            attempts: bumpAttempts(url),
            file_hash: item.fileHash,
            dedup_key: res.dedupKey,
          });
          results.push({
            source_url: url,
            outcome: state.mode === "review" ? "queued_review" : "published",
            resource_id: state.mode === "review" ? undefined : id,
            submission_id: state.mode === "review" ? item.storagePath?.split("/")[1]?.replace(".pdf", "") : undefined,
          });
        }
        state.runs.unshift({ status: "success", started_at: new Date(NOW).toISOString() });
        const runMeta = (args.p_run ?? {}) as Record<string, unknown>;
        return {
          data: {
            status: quarantined > 0 || failedCount > 0 ? "partial" : "success",
            run_id: "run-1",
            mode: state.mode,
            inserted: state.mode === "review" ? 0 : inserted,
            queued: state.mode === "review" ? inserted : 0,
            duplicate,
            quarantined,
            failed: failedCount,
            remaining: retryableRows(runMeta.source_filter, runMeta.revision_filter).length,
            results,
          },
          error: null,
        };
      }
      throw new Error(`Unexpected RPC ${fn}`);
    },
  };

  return { state, client };
}

describe("executeResourceIngestion", () => {
  it("scope filter keeps common + target branches only", () => {
    const scoped = inScopeSubjects(TEST_CATALOG, COURSE_ID);
    assert.ok(scoped.some((s) => s.code === "1001" && s.branch_id === null));
    assert.ok(scoped.some((s) => s.code === "3021"));
  });

  it("dry-run verifies real PDFs end to end without persisting anything", async () => {
    const { state, client } = createMockSupabase();
    const pdfs = new Map<string, Uint8Array>([
      ["1001(2022-Nov).pdf", await makePdf(BOARD_1001_SUPP_NOV2022)],
      ["3021.pdf", await makePdf(BOARD_3021_REG_APR2024)],
      ["old.pdf", await makePdf(BOARD_1001_SUPP_NOV2022.replace("Revision 2021", "Revision 2015"))],
    ]);
    const candidates = [
      nssCandidate("1001(2022-Nov).pdf", "1001"),
      nssCandidate("3021.pdf", "3021", "ME"),
      nssCandidate("old.pdf", "1001"),
    ];
    const result = await executeResourceIngestion({
      supabase: client,
      caller: ADMIN,
      dryRun: true,
      fixtureCandidates: candidates,
      pdfLoader: async (c) => pdfs.get(c.fileName)!,
      catalogOverride: CATALOG_OVERRIDE,
      now: () => NOW,
    });
    assert.equal(result.httpStatus, 200);
    assert.equal(result.body.status, "dry_run");
    assert.deepEqual(result.body.summary, {
      wouldPublish: 2,
      wouldDuplicate: 0,
      wouldQuarantine: 1,
      wouldFail: 0,
    });
    assert.equal(state.uploads.size, 0);
    assert.equal(state.papers.length, 0);
    assert.equal(state.queue.size, 0);
    assert.ok(!state.rpcCalls.includes("resource_ingestion_commit"));
  });

  it("publishes verified PDFs, then a second identical run inserts ZERO duplicates", async () => {
    const { state, client } = createMockSupabase();
    const pdfs = new Map<string, Uint8Array>([
      ["1001(2022-Nov).pdf", await makePdf(BOARD_1001_SUPP_NOV2022)],
      ["3021.pdf", await makePdf(BOARD_3021_REG_APR2024)],
    ]);
    const candidates = [nssCandidate("1001(2022-Nov).pdf", "1001"), nssCandidate("3021.pdf", "3021", "ME")];
    let revalidated = 0;
    const runOnce = () =>
      executeResourceIngestion({
        supabase: client,
        caller: ADMIN,
        force: true,
        fixtureCandidates: candidates,
        pdfLoader: async (c) => pdfs.get(c.fileName)!,
        catalogOverride: CATALOG_OVERRIDE,
        revalidate: () => {
          revalidated += 1;
        },
        now: () => NOW,
      });

    const first = await runOnce();
    assert.equal(first.httpStatus, 200);
    assert.equal(first.body.inserted, 2);
    assert.equal(first.body.duplicate, 0);
    assert.equal(state.papers.length, 2);
    assert.equal(state.uploads.size, 2);
    assert.equal(revalidated, 1);
    for (const key of state.uploads.keys()) {
      assert.match(key, /^materials\/2021\/2026\/[0-9a-f-]{36}\.pdf$/);
    }

    const second = await runOnce();
    assert.equal(second.body.inserted, 0);
    assert.equal(second.body.remaining, 0);
    assert.equal(state.papers.length, 2, "re-running must not create duplicate catalog rows");
    assert.equal(state.uploads.size, 2, "re-running must not upload already-known URLs");
    assert.equal(revalidated, 1, "no revalidation needed when nothing new was inserted");
  });

  it("deduplicates within a batch by both SHA-256 and normalised metadata across sources", async () => {
    const { state, client } = createMockSupabase();
    const sameBytes = await makePdf(BOARD_1001_SUPP_NOV2022);
    const rewrappedSameMetadata = await makePdf([BOARD_1001_SUPP_NOV2022, "Extra blank page"]);
    const wptcCopy: IngestionCandidate = {
      source: "wptc_kayamkulam",
      sourceUrl: "https://wptckylm.org/QP/Nov2022/TED(21)1001.pdf",
      indexUrl: "https://wptckylm.org/PrintQues.php?ex=Nov2022",
      fileName: "TED(21)1001.pdf",
      sourceLabel: "1001",
      hint: { subjectCode: "1001", materialType: "question_paper" },
    };
    const pdfs = new Map<string, Uint8Array>([
      ["1001(2022-Nov).pdf", sameBytes],
      ["TED(21)1001.pdf", sameBytes],
      ["1001-rewrapped.pdf", rewrappedSameMetadata],
    ]);
    const result = await executeResourceIngestion({
      supabase: client,
      caller: ADMIN,
      force: true,
      fixtureCandidates: [nssCandidate("1001(2022-Nov).pdf", "1001"), wptcCopy, nssCandidate("1001-rewrapped.pdf", "1001")],
      pdfLoader: async (c) => pdfs.get(c.fileName)!,
      catalogOverride: CATALOG_OVERRIDE,
      now: () => NOW,
    });
    assert.equal(result.body.inserted, 1);
    assert.equal(result.body.duplicate, 2);
    assert.equal(state.uploads.size, 1, "duplicates must be caught BEFORE uploading to storage");
    assert.equal(state.papers[0].dedup_key, `paper|${SUBJECT_IDS["1001"]}|2022|november|supplementary|standard`);
  });

  it("catches existing-library hashes via check_duplicate_hash without uploading", async () => {
    const { state, client } = createMockSupabase();
    const bytes = await makePdf(BOARD_1001_SUPP_NOV2022);
    const { createHash } = await import("node:crypto");
    state.papers.push({
      id: "manual-1",
      source_url: "manual-upload",
      file_hash: createHash("sha256").update(bytes).digest("hex"),
      dedup_key: "manual-key",
      is_published: false,
    });
    const result = await executeResourceIngestion({
      supabase: client,
      caller: ADMIN,
      force: true,
      fixtureCandidates: [nssCandidate("1001(2022-Nov).pdf", "1001")],
      pdfLoader: async () => bytes,
      catalogOverride: CATALOG_OVERRIDE,
      now: () => NOW,
    });
    assert.equal(result.body.inserted, 0);
    assert.equal(result.body.duplicate, 1);
    assert.equal(state.uploads.size, 0);
    assert.equal(state.papers[0].is_published, false, "existing moderation state must stay untouched");
  });

  it("uploads to submissions/<adminUid>/<uuid>.pdf in review mode", async () => {
    const { state, client } = createMockSupabase({ mode: "review" });
    const bytes = await makePdf(HANDBOOK_3132);
    const candidate: IngestionCandidate = {
      source: "polypmna_notes",
      sourceUrl: "https://raw.githubusercontent.com/nandurpm/poly-pmna-pdf-files/0123456789abcdef0123456789abcdef01234567/notes/2021/3132/v1/3132.pdf",
      indexUrl: "https://api.github.com/repos/nandurpm/poly-pmna-pdf-files/contents/manifests/notes-2021.json?ref=main",
      fileName: "3132-rev2021-notes.pdf",
      sourceLabel: "Programming in C",
      hint: { subjectCode: "3132", materialType: "study_notes" },
    };
    const result = await executeResourceIngestion({
      supabase: client,
      caller: ADMIN,
      force: true,
      fixtureCandidates: [candidate],
      pdfLoader: async () => bytes,
      catalogOverride: CATALOG_OVERRIDE,
      now: () => NOW,
    });
    assert.equal(result.body.queued, 1);
    assert.equal(result.body.inserted, 0);
    const [key] = [...state.uploads.keys()];
    assert.match(key, /^submissions\/34754892-497b-4c07-829e-147365cc2645\/[0-9a-f-]{36}\.pdf$/);
    const item = (result.body.items as { outcome: string; resourceId?: string }[])[0];
    assert.equal(item.outcome, "queued_review");
    assert.ok(item.resourceId);
  });

  it("rolls back every staged upload if the commit RPC fails", async () => {
    const { state, client } = createMockSupabase();
    state.commitError = { message: "subject_mismatch" };
    const result = await executeResourceIngestion({
      supabase: client,
      caller: ADMIN,
      force: true,
      fixtureCandidates: [nssCandidate("1001(2022-Nov).pdf", "1001")],
      pdfLoader: async () => makePdf(BOARD_1001_SUPP_NOV2022),
      catalogOverride: CATALOG_OVERRIDE,
      now: () => NOW,
    });
    assert.equal(result.httpStatus, 500);
    assert.equal(result.body.error, "commit_failed");
    assert.equal(result.body.rolledBackUploads, 1);
    assert.equal(state.uploads.size, 0, "no orphan storage objects may remain");
    assert.equal(state.removed.length, 1);
  });

  it("rolls back staged uploads if commit loses the advisory lock", async () => {
    const { state, client } = createMockSupabase();
    state.commitLocked = true;
    const result = await executeResourceIngestion({
      supabase: client,
      caller: ADMIN,
      force: true,
      fixtureCandidates: [nssCandidate("1001(2022-Nov).pdf", "1001")],
      pdfLoader: async () => makePdf(BOARD_1001_SUPP_NOV2022),
      catalogOverride: CATALOG_OVERRIDE,
      now: () => NOW,
    });
    assert.equal(result.httpStatus, 409);
    assert.equal(result.body.status, "locked");
    assert.equal(state.uploads.size, 0);
  });

  it("cleans up orphan uploads when SQL detects a concurrent duplicate during commit", async () => {
    const { state, client } = createMockSupabase();
    const bytes = await makePdf(BOARD_1001_SUPP_NOV2022);
    const { createHash } = await import("node:crypto");
    state.raceDuplicateHash = createHash("sha256").update(bytes).digest("hex");
    const result = await executeResourceIngestion({
      supabase: client,
      caller: ADMIN,
      force: true,
      fixtureCandidates: [nssCandidate("1001(2022-Nov).pdf", "1001")],
      pdfLoader: async () => bytes,
      catalogOverride: CATALOG_OVERRIDE,
      now: () => NOW,
    });
    assert.equal(result.body.duplicate, 1);
    assert.equal(result.body.cleanedUpUploads, 1);
    assert.equal(state.uploads.size, 0);
  });

  it("honours kill-switch and cooldown before downloading any PDF", async () => {
    let loads = 0;
    const pdfLoader = async () => {
      loads += 1;
      return makePdf(BOARD_1001_SUPP_NOV2022);
    };
    const disabled = createMockSupabase({ enabled: false });
    const d = await executeResourceIngestion({
      supabase: disabled.client,
      caller: { kind: "cron", secret: "x" },
      fixtureCandidates: [nssCandidate("1001(2022-Nov).pdf", "1001")],
      pdfLoader,
      catalogOverride: CATALOG_OVERRIDE,
      now: () => NOW,
    });
    assert.equal(d.body.status, "disabled");

    const cooling = createMockSupabase({ lastRunAgoMin: 10 });
    const c = await executeResourceIngestion({
      supabase: cooling.client,
      caller: { kind: "cron", secret: "x" },
      fixtureCandidates: [nssCandidate("1001(2022-Nov).pdf", "1001")],
      pdfLoader,
      catalogOverride: CATALOG_OVERRIDE,
      now: () => NOW,
    });
    assert.equal(c.body.status, "cooldown");
    assert.equal(c.body.retryAfterSeconds, 50 * 60);
    assert.equal(loads, 0);
  });

  it("defers remaining items when the time budget is exhausted", async () => {
    const { state, client } = createMockSupabase();
    let clock = NOW;
    const pdfs = new Map([
      ["1001(2022-Nov).pdf", await makePdf(BOARD_1001_SUPP_NOV2022)],
      ["3021.pdf", await makePdf(BOARD_3021_REG_APR2024)],
    ]);
    const result = await executeResourceIngestion({
      supabase: client,
      caller: ADMIN,
      force: true,
      timeBudgetMs: 10_000,
      fixtureCandidates: [nssCandidate("1001(2022-Nov).pdf", "1001"), nssCandidate("3021.pdf", "3021", "ME")],
      pdfLoader: async (c) => {
        clock += 12_000;
        return pdfs.get(c.fileName)!;
      },
      catalogOverride: CATALOG_OVERRIDE,
      now: () => clock,
    });
    assert.equal(result.body.deferredByBudget, 1);
    assert.equal(result.body.remaining, 1, "deferred item must remain discovered for the next run");
    assert.equal(state.papers.length, 1);
  });

  it("never resurrects quarantined PDFs under force=true — queue advances to remaining=0 (production stall regression)", async () => {
    const { state, client } = createMockSupabase();
    // 8 bad PDFs whose URLs sort first (all share one manifest transaction created_at),
    // followed by 4 valid PDFs — mirrors live Rev 2015 (8 quarantined pinned 252 behind them).
    const badCandidates = Array.from({ length: 8 }, (_, i) =>
      nssCandidate(`${2000 + i}-legacy.pdf`, "1001"),
    );
    const goodBytes = [
      await makePdf(BOARD_1001_SUPP_NOV2022),
      await makePdf(BOARD_3021_REG_APR2024),
      await makePdf(HANDBOOK_1001),
      await makePdf(HANDBOOK_3132),
    ];
    const goodCandidates: IngestionCandidate[] = [
      nssCandidate("9001-1001(2022-Nov).pdf", "1001"),
      nssCandidate("9002-3021.pdf", "3021", "ME"),
      {
        source: "polypmna_notes",
        sourceUrl: "https://raw.githubusercontent.com/nandurpm/poly-pmna-pdf-files/0123456789abcdef0123456789abcdef01234567/notes/2021/1001/v1/9003-1001.pdf",
        indexUrl: "https://api.github.com/repos/nandurpm/poly-pmna-pdf-files/contents/manifests/notes-2021.json?ref=main",
        fileName: "9003-1001.pdf",
        sourceLabel: "1001 Communication Skills in English",
        hint: { subjectCode: "1001" },
      },
      {
        source: "polypmna_notes",
        sourceUrl: "https://raw.githubusercontent.com/nandurpm/poly-pmna-pdf-files/0123456789abcdef0123456789abcdef01234567/notes/2021/3132/v1/9004-3132.pdf",
        indexUrl: "https://api.github.com/repos/nandurpm/poly-pmna-pdf-files/contents/manifests/notes-2021.json?ref=main",
        fileName: "9004-3132.pdf",
        sourceLabel: "3132",
        hint: { subjectCode: "3132" },
      },
    ];
    const allCandidates = [...badCandidates, ...goodCandidates];
    const fetchedUrls: string[] = [];
    const pdfLoader = async (c: IngestionCandidate) => {
      fetchedUrls.push(c.sourceUrl);
      const goodIdx = goodCandidates.findIndex((g) => g.sourceUrl === c.sourceUrl);
      if (goodIdx >= 0) return goodBytes[goodIdx];
      // Legacy wrong-revision paper -> deterministic quarantine.
      return makePdf(BOARD_1001_SUPP_NOV2022.replace("Revision 2021", "Revision 2015"));
    };

    const batch1 = await executeResourceIngestion({
      supabase: client,
      caller: ADMIN,
      force: true,
      limit: 8,
      fixtureCandidates: allCandidates,
      pdfLoader,
      catalogOverride: CATALOG_OVERRIDE,
      now: () => NOW,
    });
    assert.equal(batch1.body.inserted, 0);
    assert.equal(batch1.body.quarantined, 8);
    assert.equal(batch1.body.remaining, 4);

    const batch2 = await executeResourceIngestion({
      supabase: client,
      caller: ADMIN,
      force: true,
      limit: 8,
      fixtureCandidates: allCandidates,
      pdfLoader,
      catalogOverride: CATALOG_OVERRIDE,
      now: () => NOW,
    });
    assert.equal(batch2.body.inserted, 4, "batch 2 must publish the 4 valid PDFs behind the quarantined head");
    assert.equal(batch2.body.quarantined, 0);
    assert.equal(batch2.body.remaining, 0);
    assert.deepEqual(state.planForceValues, [false, false], "SQL p_force must always be false");
    assert.equal(
      fetchedUrls.filter((u) => badCandidates.some((b) => b.sourceUrl === u)).length,
      8,
      "each quarantined PDF must be downloaded exactly once, never retried on batch 2",
    );
    for (const bad of badCandidates) {
      assert.equal(state.queue.get(bad.sourceUrl)?.attempts, 1);
      assert.equal(state.queue.get(bad.sourceUrl)?.status, "quarantined");
    }
  });

  it("caps transient fetch failures at 3 attempts even with force=true while draining valid items behind them", async () => {
    const { state, client } = createMockSupabase();
    const flaky = nssCandidate("1000-flaky.pdf", "1001");
    const valid = nssCandidate("9000-3021.pdf", "3021", "ME");
    let flakyFetches = 0;
    const runBatch = () =>
      executeResourceIngestion({
        supabase: client,
        caller: ADMIN,
        force: true,
        limit: 2,
        fixtureCandidates: [flaky, valid],
        pdfLoader: async (c) => {
          if (c.sourceUrl === flaky.sourceUrl) {
            flakyFetches += 1;
            throw new Error("socket hang up");
          }
          return makePdf(BOARD_3021_REG_APR2024);
        },
        catalogOverride: CATALOG_OVERRIDE,
        now: () => NOW,
      });

    const r1 = await runBatch();
    assert.equal(r1.body.failed, 1);
    assert.equal(r1.body.inserted, 1);
    assert.equal(r1.body.remaining, 1);
    await runBatch();
    const r3 = await runBatch();
    assert.equal(r3.body.remaining, 0, "attempts>=3 failed rows leave the retryable queue");
    const r4 = await runBatch();
    assert.equal(flakyFetches, 3, "flaky item must never be fetched a 4th time");
    assert.equal(r4.body.failed, 0);
    assert.equal(state.queue.get(flaky.sourceUrl)?.attempts, 3);
  });

  it("recovers from empty file_name in plan rows without client validation drops", async () => {
    const { state, client } = createMockSupabase();
    state.emptyPlanFileName = true;
    const result = await executeResourceIngestion({
      supabase: client,
      caller: ADMIN,
      force: true,
      fixtureCandidates: [nssCandidate("1001(2022-Nov).pdf", "1001")],
      pdfLoader: async () => makePdf(BOARD_1001_SUPP_NOV2022),
      catalogOverride: CATALOG_OVERRIDE,
      now: () => NOW,
    });
    assert.equal(result.body.clientValidationFailures, 0);
    assert.equal(result.body.inserted, 1);
  });

  it("quarantines manifest hash mismatches and non-PDF bodies without uploading", async () => {
    const { state, client } = createMockSupabase();
    const bytes = await makePdf(HANDBOOK_3132);
    const pinned: IngestionCandidate = {
      source: "polypmna_notes",
      sourceUrl: "https://raw.githubusercontent.com/nandurpm/poly-pmna-pdf-files/0123456789abcdef0123456789abcdef01234567/notes/2021/3132/v1/3132.pdf",
      indexUrl: "https://api.github.com/repos/nandurpm/poly-pmna-pdf-files/contents/manifests/notes-2021.json?ref=main",
      fileName: "3132.pdf",
      sourceLabel: "3132",
      hint: { subjectCode: "3132" },
      expectedSha256: "0".repeat(64),
    };
    const result = await executeResourceIngestion({
      supabase: client,
      caller: ADMIN,
      force: true,
      fixtureCandidates: [pinned, nssCandidate("html.pdf", "1001")],
      pdfLoader: async (c) =>
        c.fileName === "html.pdf" ? new TextEncoder().encode("<html>Not Found</html>") : bytes,
      catalogOverride: CATALOG_OVERRIDE,
      now: () => NOW,
    });
    assert.equal(result.body.quarantined, 2);
    assert.equal(state.uploads.size, 0);
  });
});

describe("executeResourceIngestion — GitHub API rate-limit resilience", () => {
  it("falls back to the verified immutable manifest commit on HTTP 403 and loads manifest bytes from raw CDN", async () => {
    const { state, client } = createMockSupabase();
    const sha = VERIFIED_MANIFEST_FALLBACK_COMMITS["manifests/notes-2021.json"];
    const expectedHash = "f".repeat(64);
    const requested: string[] = [];
    const manifest = {
      revision: "2021",
      sourceCommit: "a".repeat(40),
      subjects: [
        {
          code: "1001",
          title: "1001 Communication Skills in English",
          revision: "2021",
          status: "published",
          pdfUrl: "https://raw.githubusercontent.com/nandurpm/poly-pmna-pdf-files/main/notes/2021/1001/v1/1001.pdf",
          bytes: 250_000,
          sha256: expectedHash,
        },
        ...Array.from({ length: 41 }, (_, i) => ({
          code: String(9000 + i),
          title: `Placeholder ${i}`,
          revision: "2021",
          status: "published",
          pdfUrl: `https://raw.githubusercontent.com/nandurpm/poly-pmna-pdf-files/main/notes/2021/${9000 + i}/v1/${9000 + i}.pdf`,
          bytes: 100_000,
          sha256: expectedHash,
        })),
      ],
    };
    const fetcher = new PoliteFetcher({
      sleep: async () => {},
      fetchImpl: (async (input: RequestInfo | URL) => {
        const url = String(input);
        requested.push(url);
        if (url.startsWith("https://api.github.com/repos/nandurpm/poly-pmna-pdf-files/commits")) {
          return new Response("API rate limit exceeded", { status: 403 });
        }
        if (url === `https://raw.githubusercontent.com/nandurpm/poly-pmna-pdf-files/${sha}/manifests/notes-2021.json`) {
          return new Response(JSON.stringify(manifest), { status: 200, headers: { "content-type": "application/json" } });
        }
        throw new Error(`Unexpected URL: ${url}`);
      }) as typeof fetch,
    });

    const result = await executeResourceIngestion({
      supabase: client,
      caller: ADMIN,
      dryRun: true,
      source: "polypmna_notes",
      revision: "2021",
      limit: 1,
      catalogOverride: {
        courseId: COURSE_ID,
        catalog: {
          ...TEST_CATALOG,
          subjects: [
            ...TEST_CATALOG.subjects,
            ...Array.from({ length: 41 }, (_, i) => ({
              id: `pad-${i}`,
              code: String(9000 + i),
              name: `Placeholder ${i}`,
              course_id: COURSE_ID,
              branch_id: null,
              semester_id: TEST_CATALOG.semesters[0].id,
            })),
          ],
        },
      },
      fetcher,
      pdfLoader: async () => await makePdf(HANDBOOK_1001),
      now: () => NOW,
    });

    assert.equal(result.httpStatus, 200);
    assert.equal(result.body.status, "dry_run");
    assert.equal(result.body.discovered, 42);
    assert.ok(state.rpcCalls.includes("resource_ingestion_plan"));
    assert.ok(requested.some((u) => u.includes(`/${sha}/manifests/notes-2021.json`)));
    assert.ok(!requested.some((u) => u.includes("/contents/")), "contents API must not be called");
  });

  it("caps WPTC batches at 2 PDFs (10s crawl delay cannot fit 8 in maxDuration=60)", async () => {
    assert.equal(batchLimitForSource("wptc_kayamkulam", 8), 2);
    assert.equal(batchLimitForSource("nss_pandalam", 8), 8);
    assert.equal(batchLimitForSource(null, 8), 8);
    const { state, client } = createMockSupabase();
    const pdfs = new Map<string, Uint8Array>([
      ["1001(2022-Nov).pdf", await makePdf(BOARD_1001_SUPP_NOV2022)],
      ["3021.pdf", await makePdf(BOARD_3021_REG_APR2024)],
      ["3132.pdf", await makePdf(BOARD_3132_REG_NOV2023)],
    ]);
    const wptcCandidate = (fileName: string, code: string): IngestionCandidate => ({
      source: "wptc_kayamkulam",
      revision: "2021",
      sourceUrl: `https://wptckylm.org/QP/Nov2023/${fileName}`,
      indexUrl: "https://wptckylm.org/prevQuestions.php",
      fileName,
      sourceLabel: `${code} paper`,
      hint: { subjectCode: code, materialType: "question_paper", examType: "regular", sessionMonth: "November", sessionYear: 2023 },
    });
    const result = await executeResourceIngestion({
      supabase: client,
      caller: ADMIN,
      force: true,
      source: "wptc_kayamkulam",
      revision: "2021",
      limit: 8,
      fixtureCandidates: [
        wptcCandidate("1001(2022-Nov).pdf", "1001"),
        wptcCandidate("3021.pdf", "3021"),
        wptcCandidate("3132.pdf", "3132"),
      ],
      pdfLoader: async (c) => pdfs.get(c.fileName)!,
      catalogOverride: CATALOG_OVERRIDE,
      now: () => NOW,
    });
    assert.equal(result.httpStatus, 200);
    assert.equal(result.body.inserted, 2, "only the 2-PDF WPTC cap may be examined per request");
    assert.equal(result.body.remaining, 1);
    assert.equal(state.papers.length, 2);
  });
});
