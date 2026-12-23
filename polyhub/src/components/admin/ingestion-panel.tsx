"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CheckCircle2, ExternalLink, FileSearch, FolderSync, Play, RotateCcw, ShieldAlert, Square, Undo2, Zap } from "lucide-react";
import { RESOURCE_PATH } from "@/components/admin/admin-helpers";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Alert, EmptyState, Spinner } from "@/components/ui/feedback";
import { Field, Input, Select } from "@/components/ui/form";
import { useToast } from "@/components/ui/toast";
import { INGESTION_SOURCES, INGESTION_SOURCE_IDS, MAX_BATCH_LIMIT, type IngestionSourceId } from "@/lib/ingestion/config";
import {
  MAX_BATCHES_PER_STEP,
  buildExhaustiveSteps,
  countEligibleRetryableItems,
  detectExternalRunOverlap,
  evaluateExhaustiveCompletion,
  type StepProgress,
} from "@/lib/ingestion/exhaustive";
import {
  INGESTION_SETTING_KEYS,
  type IngestionExclusion,
  type IngestionMode,
  type IngestionRunRecord,
  type ProcessedItemResult,
} from "@/lib/ingestion/shared";
import { REVISION_SCHEMES, REVISION_SCHEME_META, revisionTitle, type RevisionScheme } from "@/lib/revisions";
import { createClient } from "@/lib/supabase/client";
import type { AppRole } from "@/lib/types";
import { formatBytes, formatDateTime, friendlyError, timeAgo } from "@/lib/utils";

type QuarantinedRow = {
  id: string;
  ingestion_source: string;
  source_url: string;
  source_label: string | null;
  subject_code: string | null;
  title: string | null;
  reason: string | null;
  attempts: number;
  updated_at: string;
};

type StatusPayload = {
  enabled: boolean;
  mode: IngestionMode;
  cooldown_minutes: number;
  batch_size: number;
  counts: {
    total?: number;
    discovered?: number;
    published?: number;
    queued_review?: number;
    duplicate?: number;
    quarantined?: number;
    excluded?: number;
    failed?: number;
    retryable?: number;
  };
  by_revision?: Record<
    string,
    {
      subjects?: number;
      library_published?: number;
      queue_total?: number;
      published?: number;
      pending?: number;
      duplicate?: number;
      quarantined?: number;
    }
  >;
  excluded_total: number;
  runs: IngestionRunRecord[];
  quarantined: QuarantinedRow[];
  exclusions: IngestionExclusion[];
};

type RunResponse = {
  status: string;
  runId?: string | null;
  message?: string;
  mode?: IngestionMode;
  dryRun?: boolean;
  discovered?: number;
  inserted?: number;
  queued?: number;
  duplicate?: number;
  quarantined?: number;
  excluded?: number;
  failed?: number;
  remaining?: number;
  durationMs?: number;
  summary?: {
    wouldPublish: number;
    wouldDuplicate: number;
    wouldQuarantine: number;
    wouldFail: number;
  };
  items?: ProcessedItemResult[];
};


export { EXHAUSTIVE_MIRROR_STEPS, WPTC_STEP, type ExhaustiveStep } from "@/lib/ingestion/exhaustive";

type ExhaustiveTotals = {
  batches: number;
  published: number;
  queued: number;
  duplicate: number;
  quarantined: number;
  failed: number;
};

type ExhaustiveLogLine = { at: string; text: string; tone?: "ok" | "warn" | "err" };

const SETTING_DESCRIPTIONS: Record<string, string> = {
  [INGESTION_SETTING_KEYS.enabled]: "Allow scheduled educational resource ingestion runs",
  [INGESTION_SETTING_KEYS.mode]: "auto_publish stores verified PDFs in materials; review queues them in student_submissions",
  [INGESTION_SETTING_KEYS.cooldownMinutes]: "Minimum minutes between scheduled resource ingestion runs",
  [INGESTION_SETTING_KEYS.batchSize]: "Maximum PDFs downloaded per ingestion batch (1-8)",
};

const OUTCOME_BADGE: Record<string, { label: string; variant: "success" | "warning" | "danger" | "neutral" | "brand" }> = {
  published: { label: "Published", variant: "success" },
  queued_review: { label: "Queued for review", variant: "brand" },
  duplicate: { label: "Duplicate", variant: "neutral" },
  excluded: { label: "Excluded", variant: "neutral" },
  quarantined: { label: "Quarantined", variant: "warning" },
  failed: { label: "Retryable error", variant: "danger" },
  dry_run_publish: { label: "Would ingest", variant: "success" },
  dry_run_duplicate: { label: "Would skip (duplicate)", variant: "neutral" },
  dry_run_quarantined: { label: "Would quarantine", variant: "warning" },
};

export function AdminIngestionPanel({ role, onDone, currentUserId }: { role: AppRole; onDone: () => void; currentUserId: string }) {
  const router = useRouter();
  const { toast } = useToast();
  const [status, setStatus] = useState<StatusPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [migrationMissing, setMigrationMissing] = useState(false);
  const [busy, setBusy] = useState<"preview" | "run" | "settings" | "item" | null>(null);
  const [source, setSource] = useState<IngestionSourceId | "all">("all");
  const [revision, setRevision] = useState<RevisionScheme | "all">("all");
  const [limit, setLimit] = useState(4);
  const [lastResult, setLastResult] = useState<RunResponse | null>(null);
  const [exhaustiveRunning, setExhaustiveRunning] = useState(false);
  const [includeWptc, setIncludeWptc] = useState(false);
  const [exhaustiveTotals, setExhaustiveTotals] = useState<ExhaustiveTotals | null>(null);
  const [exhaustiveLog, setExhaustiveLog] = useState<ExhaustiveLogLine[]>([]);
  const [exhaustiveDone, setExhaustiveDone] = useState(false);
  const [exhaustiveIncomplete, setExhaustiveIncomplete] = useState<string | null>(null);
  const stopExhaustiveRef = useRef(false);
  const exhaustiveRunningRef = useRef(false);

  const applyStatus = useCallback((data: unknown, rpcError: { code?: string; message: string } | null) => {
    setLoading(false);
    if (rpcError) {
      if (rpcError.code === "PGRST202" || rpcError.message.includes("resource_ingestion_status")) {
        setMigrationMissing(true);
        setError(null);
      } else {
        setError(friendlyError(rpcError));
      }
      return;
    }
    setMigrationMissing(false);
    setError(null);
    const payload = data as unknown as StatusPayload;
    setStatus(payload);
    setLimit((current) => (current === 4 && payload.batch_size ? payload.batch_size : current));
  }, []);

  const refreshStatus = useCallback(async (): Promise<StatusPayload | null> => {
    const { data, error: rpcError } = await createClient().rpc("resource_ingestion_status");
    applyStatus(data, rpcError);
    return rpcError ? null : (data as unknown as StatusPayload);
  }, [applyStatus]);

  useEffect(() => {
    let cancelled = false;
    createClient()
      .rpc("resource_ingestion_status")
      .then(({ data, error: rpcError }) => {
        if (!cancelled) applyStatus(data, rpcError);
      });
    return () => {
      cancelled = true;
    };
  }, [applyStatus]);


  function appendExhaustiveLog(text: string, tone: ExhaustiveLogLine["tone"] = "ok") {
    const at = new Date().toLocaleTimeString();
    setExhaustiveLog((prev) => [...prev.slice(-79), { at, text, tone }]);
  }

  function stopExhaustive() {
    stopExhaustiveRef.current = true;
    appendExhaustiveLog("Stop requested — finishing the current batch safely before halting.", "warn");
  }

  async function runExhaustiveSync() {
    if (exhaustiveRunningRef.current) return;
    if (status?.mode !== "auto_publish") {
      setError("Exhaustive sync publishes directly to the library. Switch ingestion mode to Auto-publish first (or use single batches in Review mode).");
      return;
    }
    const ok = window.confirm(
      "Run exhaustive live sync using your admin session?\n\n" +
        "1. Syncs live SBTE Kerala notifications.\n" +
        "2. Drains SITTTR Rev 2015, 2021 & 2026 (syllabi, model papers, lab manuals), POLY PMNA Rev 2021 & 2026 notes, and NSS Rev 2021 board papers in batches of up to 8 PDFs until every queue is verified empty.\n" +
        "3. Quarantines any mismatched/legacy/scanned PDF once (never retried automatically) and deduplicates by SHA-256 + revision + subject.\n" +
        "4. Run in ONE browser tab only — single-batch controls are locked while this runs, and sync auto-pauses if another session starts a run.\n\n" +
        "Keep this tab open (~20-35 minutes). You can press Stop at any time; already-published items are never duplicated on resume.",
    );
    if (!ok) return;

    exhaustiveRunningRef.current = true;
    stopExhaustiveRef.current = false;
    setExhaustiveRunning(true);
    setExhaustiveDone(false);
    setExhaustiveIncomplete(null);
    setError(null);
    setLastResult(null);
    setExhaustiveLog([]);
    const totals: ExhaustiveTotals = { batches: 0, published: 0, queued: 0, duplicate: 0, quarantined: 0, failed: 0 };
    setExhaustiveTotals({ ...totals });
    const sleep = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));
    // Seed the "already existed" run set from a FRESH status read, immediately
    // before the session clock starts. The page-load `status` state can be
    // minutes stale; seeding from it let runs committed after page load (by
    // this tab's own earlier batches or a previous resume) fall outside both
    // sets and get flagged as a phantom "external run", aborting the loop.
    const seeded = await refreshStatus();
    const sessionStartedAtMs = Date.now();
    const ownRunIds = new Set<string>();
    const priorRunIds = new Set((seeded?.runs ?? status?.runs ?? []).map((r) => r.id));
    const steps = buildExhaustiveSteps(includeWptc);
    const progress: Record<string, StepProgress> = {};
    let aborted = false;
    let abortReason = "";

    const checkOverlap = (fresh: StatusPayload | null): boolean => {
      const conflict = detectExternalRunOverlap({
        runs: fresh?.runs ?? [],
        ownRunIds,
        priorRunIds,
        sessionStartedAtMs,
        currentActorId: currentUserId,
      });
      if (!conflict) return false;
      abortReason = `Another ingestion run (${conflict.status}, started ${timeAgo(conflict.started_at)}) committed outside this tab — paused automatically to prevent overlapping batches. Close other admin/CLI syncs, then press Resume exhaustive sync.`;
      appendExhaustiveLog(`  ⚠ ${abortReason}`, "err");
      aborted = true;
      stopExhaustiveRef.current = true;
      return true;
    };

    try {
      // Phase 0: SBTE notifications (same admin session; table RPC, no Storage write).
      appendExhaustiveLog("Syncing live SBTE Kerala notifications…");
      try {
        const notifRes = await fetch("/api/notifications/sync", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ force: true }),
        });
        const notifBody = (await notifRes.json().catch(() => ({}))) as Record<string, unknown>;
        if (notifRes.ok) {
          appendExhaustiveLog(
            `SBTE notifications: discovered=${notifBody.discovered ?? 0} · inserted=${notifBody.inserted ?? 0} · updated=${notifBody.updated ?? 0} · duplicate=${notifBody.duplicate ?? 0}`,
          );
        } else {
          appendExhaustiveLog(`SBTE notifications sync returned HTTP ${notifRes.status}: ${String(notifBody.message ?? "will retry via daily cron")}`, "warn");
        }
      } catch {
        appendExhaustiveLog("SBTE notifications request failed; continuing with resource ingestion.", "warn");
      }
      appendExhaustiveLog("Rev 2019 (Part-Time P): 186 catalog subjects active; no separate Part-Time manifest exists — full-time Rev 2015 files are never relabelled.");

      for (let s = 0; s < steps.length; s += 1) {
        if (stopExhaustiveRef.current) break;
        const step = steps[s];
        progress[step.id] = { remaining: null, drained: false };
        appendExhaustiveLog(`[${s + 1}/${steps.length}] ${step.label}`);
        let idleBatches = 0;
        let completedBatches = 0;

        for (let batch = 1; batch <= MAX_BATCHES_PER_STEP; batch += 1) {
          if (stopExhaustiveRef.current) break;
          const batchStartedAtMs = Date.now();
          let data: RunResponse | null = null;
          let lastErr = "";

          for (let attempt = 1; attempt <= 4; attempt += 1) {
            try {
              const res = await fetch("/api/ingestion/run", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ dryRun: false, force: true, limit: MAX_BATCH_LIMIT, source: step.source, revision: step.revision }),
              });
              const body = (await res.json().catch(() => ({}))) as RunResponse & { retryAfterSeconds?: number };
              if (res.status === 429 || body.status === "cooldown" || body.status === "locked" || res.status === 502 || res.status === 504) {
                lastErr = body.message ?? `HTTP ${res.status}`;
                const waitMs = Math.min(60_000, Math.max(8_000, (body.retryAfterSeconds ?? 10) * 1000));
                appendExhaustiveLog(`  ${body.status ?? res.status} — retrying in ${Math.round(waitMs / 1000)}s (attempt ${attempt}/4)`, "warn");
                await sleep(waitMs);
                continue;
              }
              if (!res.ok || body.status === "error" || body.status === "failed") {
                lastErr = body.message ?? `HTTP ${res.status}`;
                await sleep(6_000);
                continue;
              }
              data = body;
              break;
            } catch (err) {
              lastErr = err instanceof Error ? err.message : "Network error";
              await sleep(6_000);
            }
          }

          if (!data) {
            abortReason = `Exhaustive sync paused during ${step.label}: ${lastErr}`;
            appendExhaustiveLog(`Step paused after repeated errors: ${lastErr}. Fix the issue and press Resume exhaustive sync to continue (published rows are skipped).`, "err");
            setError(abortReason);
            aborted = true;
            break;
          }

          completedBatches = batch;
          if (data.runId) ownRunIds.add(data.runId);
          const stepRemaining = data.remaining ?? null;
          progress[step.id] = { remaining: stepRemaining, drained: stepRemaining === 0 };

          totals.batches += 1;
          totals.published += data.inserted ?? 0;
          totals.queued += data.queued ?? 0;
          totals.duplicate += data.duplicate ?? 0;
          totals.quarantined += (data.quarantined ?? 0) + (data.excluded ?? 0);
          totals.failed += data.failed ?? 0;
          setExhaustiveTotals({ ...totals });

          const examined = (data.inserted ?? 0) + (data.queued ?? 0) + (data.duplicate ?? 0) + (data.quarantined ?? 0) + (data.excluded ?? 0) + (data.failed ?? 0);
          appendExhaustiveLog(
            `  batch ${batch}: +${data.inserted ?? 0} published · ${data.duplicate ?? 0} dup · ${data.quarantined ?? 0} newly quarantined · ${data.failed ?? 0} failed · ${stepRemaining ?? "?"} remaining (${Math.round((data.durationMs ?? 0) / 1000)}s)`,
          );

          // Refresh every batch so dashboard counters stay live AND any run committed
          // by a second tab / CLI / cron during our download phase pauses this loop.
          // Claim the newest run started at/after this batch as ours first: a
          // batch response without runId must never trip the overlap detector.
          const fresh = await refreshStatus();
          if (!data.runId) {
            const newest = fresh?.runs?.find((r) => Date.parse(r.started_at) >= batchStartedAtMs);
            if (newest) ownRunIds.add(newest.id);
          }
          if (checkOverlap(fresh)) break;

          if (stepRemaining === 0) {
            appendExhaustiveLog(`  ✓ ${step.label} drained (remaining = 0).`);
            break;
          }
          idleBatches = examined === 0 ? idleBatches + 1 : 0;
          if (idleBatches >= 2) {
            appendExhaustiveLog(`  ⚠ No progress for 2 batches on ${step.label} (${stepRemaining ?? "?"} still queued); moving on so other queues can drain. This step stays marked INCOMPLETE.`, "warn");
            break;
          }
          await sleep(1_000);
        }

        if (!aborted && !stopExhaustiveRef.current && !progress[step.id].drained && completedBatches >= MAX_BATCHES_PER_STEP) {
          appendExhaustiveLog(`  ⚠ Reached ${MAX_BATCHES_PER_STEP}-batch safety cap on ${step.label} (${progress[step.id].remaining ?? "?"} remaining); press Resume exhaustive sync after this pass to continue.`, "warn");
        }
        if (aborted || stopExhaustiveRef.current) break;
      }
    } finally {
      // Independent read-only verification of every eligible queue row in Postgres.
      // Never report "Complete" from optimistic batch arithmetic alone.
      let eligibleTotal: number | null = null;
      let eligibleByStep: Record<string, number> = {};
      try {
        const { data: retryRows, error: retryError } = await createClient()
          .from("resource_ingestion_items")
          .select("ingestion_source, revision")
          .or("status.eq.discovered,and(status.eq.failed,attempts.lt.3)")
          .limit(5000);
        if (!retryError) {
          const eligible = countEligibleRetryableItems(retryRows ?? [], steps);
          eligibleTotal = eligible.total;
          eligibleByStep = eligible.byStep;
        }
      } catch {
        // Leave eligibleTotal = null -> completion stays false until verified.
      }

      const latest = await refreshStatus();
      if (!aborted && !stopExhaustiveRef.current) checkOverlap(latest);

      const stoppedByUser = stopExhaustiveRef.current && !aborted;
      const completion = evaluateExhaustiveCompletion({
        steps,
        progress,
        eligiblePending: eligibleTotal,
        aborted,
        stopped: stopExhaustiveRef.current,
      });

      exhaustiveRunningRef.current = false;
      setExhaustiveRunning(false);
      setExhaustiveDone(completion.complete);
      onDone();
      router.refresh();

      if (completion.complete) {
        setExhaustiveIncomplete(null);
        appendExhaustiveLog(`✓ All ${steps.length} eligible queues independently verified EMPTY (0 retryable PDFs remaining).`);
        toast({
          title: "Exhaustive sync complete — all eligible queues verified empty",
          description: `${totals.published} published · ${totals.duplicate} duplicates skipped · ${totals.quarantined + totals.failed} quarantine events across ${totals.batches} batches. Library caches revalidated.`,
          variant: "success",
        });
      } else {
        const remainingText =
          eligibleTotal !== null ? `${eligibleTotal} eligible PDF(s) still queued` : `${completion.trackedRemaining}+ PDF(s) still queued (final count unverified)`;
        const backlogByStep = steps
          .filter((step) => (eligibleByStep[step.id] ?? 0) > 0)
          .map((step) => `${step.id}: ${eligibleByStep[step.id]}`)
          .join(" · ");
        const reason = aborted
          ? abortReason || "Sync paused after an error."
          : stoppedByUser
            ? "Stopped by user after the current batch."
            : `Unfinished queues: ${completion.unfinishedStepIds.join(", ")}.`;
        const summary = `${reason} ${remainingText}${backlogByStep ? ` (${backlogByStep})` : ""}. Completed work is preserved — press Resume exhaustive sync to continue.`;
        setExhaustiveIncomplete(summary);
        appendExhaustiveLog(`■ Sync NOT complete: ${summary}`, "warn");
        toast({
          title: stoppedByUser ? "Exhaustive sync stopped (queues not empty)" : "Exhaustive sync incomplete",
          description: summary,
          variant: aborted ? "error" : "default",
        });
      }
    }
  }

  async function callRun(dryRun: boolean) {
    if (exhaustiveRunningRef.current) return;
    if (!dryRun && status?.mode === "auto_publish") {
      const ok = window.confirm(
        `Run a live batch of up to ${limit} verified PDFs${revision === "all" ? "" : ` for ${revisionTitle(revision)}`}? Documents that pass revision-scheme, course-code and title checks will be published immediately. Run a dry run first if unsure.`,
      );
      if (!ok) return;
    }
    setBusy(dryRun ? "preview" : "run");
    setError(null);
    try {
      const response = await fetch("/api/ingestion/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          dryRun,
          force: true,
          source: source === "all" ? null : source,
          revision: revision === "all" ? null : revision,
          limit,
        }),
      });
      const data = (await response.json()) as RunResponse;
      if (!response.ok) {
        if (data.status === "error" && "error" in data && data.error === "migration_missing") {
          setMigrationMissing(true);
        }
        setError(data.message ?? "Ingestion request failed.");
        setLastResult(null);
        return;
      }
      setLastResult(data);
      if (!dryRun) {
        toast({
          title: "Ingestion batch complete",
          description: `${data.inserted ?? 0} published · ${data.queued ?? 0} queued · ${data.duplicate ?? 0} duplicates · ${data.quarantined ?? 0} quarantined · ${data.remaining ?? 0} remaining`,
          variant: data.status === "failed" ? "error" : "success",
        });
        await refreshStatus();
        onDone();
      }
    } catch {
      setError("Could not reach /api/ingestion/run. Check your connection and try again.");
    } finally {
      setBusy(null);
    }
  }

  async function saveSetting(key: string, value: boolean | string | number) {
    setBusy("settings");
    setError(null);
    const supabase = createClient();
    const { error: saveError } = await supabase.from("app_settings").upsert({
      key,
      value,
      description: SETTING_DESCRIPTIONS[key],
    });
    setBusy(null);
    if (saveError) {
      console.error("Ingestion setting save failed:", saveError);
      setError(friendlyError(saveError));
      return;
    }
    toast({ title: "Ingestion settings saved", variant: "success" });
    await refreshStatus();
  }

  async function allowRetry(input: { exclusionId?: string; itemId?: string }) {
    setBusy("item");
    const supabase = createClient();
    const { error: rpcError } = await supabase.rpc("admin_allow_resource_ingestion", {
      p_exclusion_id: input.exclusionId,
      p_item_id: input.itemId,
    });
    setBusy(null);
    if (rpcError) {
      toast({ title: "Could not update item", description: friendlyError(rpcError), variant: "error" });
      return;
    }
    toast({ title: "Item will be retried on the next batch", variant: "success" });
    await refreshStatus();
  }

  if (loading) {
    return (
      <Card className="flex items-center gap-3 p-6 text-sm text-muted">
        <Spinner /> Loading ingestion status…
      </Card>
    );
  }

  if (migrationMissing) {
    return (
      <Alert variant="warning" title="Resource ingestion migration is not applied yet">
        <p>
          Apply <code className="font-mono">supabase/migrations/20261205000200_resource_ingestion.sql</code> (
          <code className="font-mono">npm run db:migrate</code>) to create the provenance indexes, ingestion queue,
          exclusions and RPCs. No service-role key is required.
        </p>
      </Alert>
    );
  }

  const counts = status?.counts ?? {};
  const cooldownValue = status?.cooldown_minutes ?? 60;

  return (
    <div className="space-y-5">
      <Card className="space-y-4 border-brand/25 p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <FolderSync className="h-4 w-4 text-brand" />
              <h2 className="font-display text-base font-semibold text-ink">Educational resource ingestion</h2>
              <Badge variant={status?.enabled ? "success" : "warning"}>
                {status?.enabled ? "Scheduled enabled" : "Scheduled paused"}
              </Badge>
              <Badge variant="neutral">
                {status?.mode === "review" ? "Review queue (submissions)" : "Auto-publish (materials)"}
              </Badge>
            </div>
            <p className="mt-1 max-w-3xl text-xs text-muted">
              Discovers official SITTTR syllabi, model question papers & lab manuals (2015, 2021, 2026) and POLY PMNA notes (2021, 2026), validates %PDF bytes and size,
              extracts text, checks course code + title + scheme, and deduplicates by SHA-256 and normalised metadata.
              Deleted or rejected items are excluded permanently unless re-allowed below.
            </p>
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {[
            { label: "Pending", value: counts.retryable ?? 0 },
            { label: "Published", value: counts.published ?? 0 },
            { label: "In review", value: counts.queued_review ?? 0 },
            { label: "Duplicates", value: counts.duplicate ?? 0 },
            { label: "Quarantined", value: (counts.quarantined ?? 0) + (counts.failed ?? 0) },
            { label: "Excluded", value: status?.excluded_total ?? 0 },
          ].map((stat) => (
            <div key={stat.label} className="rounded-xl border border-line bg-surface-2 p-3">
              <p className="text-xs text-muted">{stat.label}</p>
              <p className="mt-1 font-display text-xl font-semibold text-ink">{stat.value}</p>
            </div>
          ))}
        </div>

        <div className="rounded-2xl border border-brand/25 bg-brand/[0.04] p-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="max-w-2xl">
              <div className="flex items-center gap-2">
                <Zap className="h-4 w-4 text-brand" />
                <h3 className="text-sm font-semibold text-ink">Exhaustive production sync (all revisions)</h3>
                {exhaustiveDone && (
                  <Badge variant="success">
                    <CheckCircle2 className="h-3 w-3" /> Verified empty
                  </Badge>
                )}
                {!exhaustiveDone && exhaustiveIncomplete && !exhaustiveRunning && (
                  <Badge variant="warning">Queues not empty</Badge>
                )}
              </div>
              <p className="mt-1 text-xs leading-relaxed text-muted">
                Uses your admin session (RLS enforced; no service-role key). Syncs SBTE notifications, then drains
                SITTTR Rev 2015 / 2021 / 2026, POLY PMNA Rev 2021 / 2026 and NSS Rev 2021 queues to completion in
                8-PDF batches (&lt;60s each on Vercel Hobby), revalidating /materials, /question-papers,
                /important-questions, /notifications and global search after every batch. Safe to stop &amp; resume.
                Run in one browser tab only; quarantined PDFs are skipped automatically and never reset by normal batches.
              </p>
              <label className="mt-2 inline-flex items-center gap-2 text-xs text-muted">
                <input
                  type="checkbox"
                  checked={includeWptc}
                  disabled={exhaustiveRunning}
                  onChange={(e) => setIncludeWptc(e.target.checked)}
                  className="h-3.5 w-3.5 accent-brand"
                />
                Also include WPTC Kayamkulam (10s robots crawl delay per subpage — much slower)
              </label>
            </div>
            <div className="flex items-center gap-2">
              {exhaustiveRunning ? (
                <Button type="button" variant="danger" onClick={stopExhaustive}>
                  <Square className="h-3.5 w-3.5" /> Stop after batch
                </Button>
              ) : (
                <Button type="button" disabled={busy !== null || loading || status?.mode !== "auto_publish"} onClick={() => void runExhaustiveSync()}>
                  <Zap className="h-4 w-4" /> {exhaustiveTotals ? "Resume exhaustive sync" : "Run exhaustive sync"}
                </Button>
              )}
            </div>
          </div>

          {exhaustiveTotals && (
            <div className="mt-3 space-y-2">
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
                <span><strong className="text-ink">{exhaustiveTotals.batches}</strong> batches</span>
                <span><strong className="text-success">{exhaustiveTotals.published}</strong> published</span>
                <span><strong className="text-ink">{exhaustiveTotals.duplicate}</strong> duplicates skipped</span>
                <span title="Item outcomes across batches in this session; unique quarantined PDFs are shown in the Quarantined card above.">
                  <strong className="text-warning">{exhaustiveTotals.quarantined + exhaustiveTotals.failed}</strong> quarantine events
                </span>
                {exhaustiveRunning && <Spinner className="text-brand" />}
              </div>
              <div
                className="max-h-52 overflow-y-auto rounded-xl border border-line bg-surface p-2.5 font-mono text-[11px] leading-relaxed"
                aria-live="polite"
              >
                {exhaustiveLog.map((line, i) => (
                  <div
                    key={`${line.at}-${i}`}
                    className={line.tone === "err" ? "text-danger" : line.tone === "warn" ? "text-warning" : "text-muted"}
                  >
                    <span className="opacity-60">[{line.at}]</span> {line.text}
                  </div>
                ))}
              </div>
            </div>
          )}
          {!exhaustiveRunning && exhaustiveIncomplete && (
            <Alert variant="warning" title="Exhaustive sync not complete">
              {exhaustiveIncomplete}
            </Alert>
          )}
        </div>

        {status?.by_revision && (
          <div className="grid gap-2 sm:grid-cols-5">
            {REVISION_SCHEMES.map((rev) => {
              const r = status.by_revision?.[rev];
              const meta = REVISION_SCHEME_META[rev];
              return (
                <button
                  key={rev}
                  type="button"
                  onClick={() => setRevision((cur) => (cur === rev ? "all" : rev))}
                  className={`rounded-xl border p-2.5 text-left transition-colors ${
                    revision === rev ? "border-brand/50 bg-brand/10" : "border-line bg-surface-2 hover:border-brand/30"
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-xs font-semibold text-ink">{meta.shortLabel}</span>
                    <Badge variant={meta.availability === "no_diploma_scheme" ? "warning" : "neutral"} className="px-1.5 text-[10px]">
                      {r?.subjects ?? 0} subj
                    </Badge>
                  </div>
                  <p className="mt-1 text-[11px] text-muted">
                    {r?.library_published ?? 0} live · {r?.pending ?? 0} pending · {r?.quarantined ?? 0} quarantined
                  </p>
                </button>
              );
            })}
          </div>
        )}

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="Revision scheme" htmlFor="ing-revision">
            <Select
              id="ing-revision"
              value={revision}
              onChange={(e) => setRevision(e.target.value as RevisionScheme | "all")}
            >
              <option value="all">All mirrored revisions</option>
              {REVISION_SCHEMES.filter((r) => r !== "2022").map((rev) => (
                <option key={rev} value={rev}>
                  {REVISION_SCHEME_META[rev].label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Source" htmlFor="ing-source">
            <Select
              id="ing-source"
              value={source}
              onChange={(e) => setSource(e.target.value as IngestionSourceId | "all")}
            >
              <option value="all">All verified sources</option>
              {INGESTION_SOURCE_IDS.map((id) => (
                <option key={id} value={id}>
                  {INGESTION_SOURCES[id].label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Batch size (PDFs)" htmlFor="ing-limit">
            <Select id="ing-limit" value={String(limit)} onChange={(e) => setLimit(Number(e.target.value))}>
              {Array.from({ length: MAX_BATCH_LIMIT }, (_, i) => i + 1).map((n) => (
                <option key={n} value={n}>
                  {n} PDF{n === 1 ? "" : "s"} per batch
                </option>
              ))}
            </Select>
          </Field>
          <div className="flex items-end gap-2">
            <Button
              type="button"
              variant="secondary"
              disabled={busy !== null || exhaustiveRunning}
              onClick={() => void callRun(true)}
            >
              {busy === "preview" ? <Spinner /> : <FileSearch className="h-4 w-4" />}
              Preview (dry run)
            </Button>
            <Button type="button" disabled={busy !== null || exhaustiveRunning} onClick={() => void callRun(false)}>
              {busy === "run" ? <Spinner /> : <Play className="h-4 w-4" />}
              Run batch
            </Button>
          </div>
        </div>
        <p className="text-xs text-muted">
          Batches stop before the 46s time budget and resume where they left off. SITTTR & POLY PMNA manifests and PDFs are pinned to
          immutable Git commit SHAs and SHA-256 verified before storage. Select one revision at a time for fastest batches.
        </p>

        {error && <Alert variant="error">{error}</Alert>}

        {lastResult && (
          <div className="space-y-3 rounded-xl border border-line bg-surface-2 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-medium text-ink">
                {lastResult.dryRun ? "Dry run (nothing written)" : "Batch result"}:{" "}
                {lastResult.dryRun && lastResult.summary
                  ? `${lastResult.summary.wouldPublish} would ingest · ${lastResult.summary.wouldDuplicate} duplicates · ${lastResult.summary.wouldQuarantine} quarantined`
                  : `${lastResult.inserted ?? 0} published · ${lastResult.queued ?? 0} queued · ${lastResult.duplicate ?? 0} duplicates · ${lastResult.quarantined ?? 0} quarantined`}
                {typeof lastResult.remaining === "number" ? ` · ${lastResult.remaining} remaining` : ""}
              </p>
              <Button size="sm" variant="ghost" onClick={() => setLastResult(null)}>
                Dismiss
              </Button>
            </div>
            {lastResult.items && lastResult.items.length > 0 ? (
              <ul className="space-y-2">
                {lastResult.items.map((item) => {
                  const badge = OUTCOME_BADGE[item.outcome] ?? { label: item.outcome, variant: "neutral" as const };
                  const detailBase = item.resource ? RESOURCE_PATH[item.resource.kind] : null;
                  return (
                    <li key={item.candidate.sourceUrl} className="rounded-lg border border-line bg-surface p-3 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge variant={badge.variant}>{badge.label}</Badge>
                          <span className="font-medium text-ink">
                            {item.resource?.title ?? item.candidate.sourceLabel ?? item.candidate.fileName}
                          </span>
                        </div>
                        <div className="flex items-center gap-2 text-muted">
                          {item.fileSize ? <span>{formatBytes(item.fileSize)}</span> : null}
                          {item.resource?.confidence ? (
                            <span>conf {(item.resource.confidence * 100).toFixed(0)}%</span>
                          ) : null}
                          <a
                            href={item.candidate.sourceUrl}
                            target="_blank"
                            rel="noopener noreferrer nofollow"
                            className="inline-flex items-center gap-1 text-brand hover:underline"
                          >
                            Source <ExternalLink className="h-3 w-3" />
                          </a>
                          {detailBase && item.resourceId && item.outcome === "published" && (
                            <Link href={`${detailBase}/${item.resourceId}`} className="text-brand hover:underline">
                              View in library
                            </Link>
                          )}
                        </div>
                      </div>
                      {item.fileHash && (
                        <p className="mt-1 font-mono text-[11px] text-muted">
                          sha256 {item.fileHash.slice(0, 16)}…
                          {item.resource ? ` · ${item.resource.dedupKey}` : ""}
                        </p>
                      )}
                      {item.reason && <p className="mt-1 text-muted">{item.reason}</p>}
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="text-xs text-muted">
                {lastResult.message ??
                  "No pending PDFs to fetch — every discovered candidate is already published, queued, deduplicated or excluded."}
              </p>
            )}
          </div>
        )}

        {role === "super_admin" ? (
          <div className="grid gap-3 border-t border-line pt-4 sm:grid-cols-4">
            <Field label="Scheduled runs" htmlFor="ing-enabled">
              <Select
                id="ing-enabled"
                disabled={busy === "settings"}
                value={status?.enabled ? "true" : "false"}
                onChange={(e) => void saveSetting(INGESTION_SETTING_KEYS.enabled, e.target.value === "true")}
              >
                <option value="true">Enabled</option>
                <option value="false">Paused</option>
              </Select>
            </Field>
            <Field label="Storage / publishing mode" htmlFor="ing-mode">
              <Select
                id="ing-mode"
                disabled={busy === "settings"}
                value={status?.mode ?? "auto_publish"}
                onChange={(e) => void saveSetting(INGESTION_SETTING_KEYS.mode, e.target.value)}
              >
                <option value="auto_publish">Auto-publish verified (materials)</option>
                <option value="review">Queue for moderation (submissions)</option>
              </Select>
            </Field>
            <Field label="Cooldown (minutes)" htmlFor="ing-cooldown">
              <Input
                id="ing-cooldown"
                type="number"
                min={0}
                max={1440}
                disabled={busy === "settings"}
                key={cooldownValue}
                defaultValue={cooldownValue}
                onBlur={(e) => {
                  const next = Number(e.target.value);
                  if (Number.isInteger(next) && next >= 0 && next <= 1440 && next !== cooldownValue) {
                    void saveSetting(INGESTION_SETTING_KEYS.cooldownMinutes, next);
                  }
                }}
              />
            </Field>
            <Field label="Default batch size" htmlFor="ing-batch">
              <Select
                id="ing-batch"
                disabled={busy === "settings"}
                value={String(status?.batch_size ?? 4)}
                onChange={(e) => void saveSetting(INGESTION_SETTING_KEYS.batchSize, Number(e.target.value))}
              >
                {Array.from({ length: MAX_BATCH_LIMIT }, (_, i) => i + 1).map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
        ) : (
          <p className="border-t border-line pt-3 text-xs text-muted">
            Only a super admin can change ingestion mode, cooldown or scheduled-run settings.
          </p>
        )}
      </Card>

      <Card className="space-y-3 p-5">
        <div className="flex items-center gap-2">
          <ShieldAlert className="h-4 w-4 text-brand" />
          <h3 className="font-display text-base font-semibold text-ink">Quarantined &amp; failed documents</h3>
        </div>
        <p className="text-xs text-muted">
          Documents held back because they were not Revision 2021, had conflicting course codes/titles, were scanned
          without text, returned HTML instead of PDF, or had an ambiguous branch. Nothing here is publicly visible.
        </p>
        {!status || status.quarantined.length === 0 ? (
          <EmptyState title="No quarantined documents" description="Every processed document passed verification." />
        ) : (
          <ul className="divide-y divide-line">
            {status.quarantined.map((item) => (
              <li key={item.id} className="flex flex-wrap items-start justify-between gap-3 py-3 text-xs">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant="mono">{INGESTION_SOURCES[item.ingestion_source as IngestionSourceId]?.institution ?? item.ingestion_source}</Badge>
                    {item.subject_code && <Badge variant="mono">{item.subject_code}</Badge>}
                    <a
                      href={item.source_url}
                      target="_blank"
                      rel="noopener noreferrer nofollow"
                      className="font-medium break-all text-ink hover:text-brand"
                    >
                      {item.source_label ?? item.source_url}
                    </a>
                  </div>
                  <p className="mt-1 text-muted">{item.reason ?? "Held for review"}</p>
                  <p className="mt-0.5 text-[11px] text-muted">
                    {item.attempts} attempt{item.attempts === 1 ? "" : "s"} · {timeAgo(item.updated_at)}
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={busy === "item"}
                  onClick={() => void allowRetry({ itemId: item.id })}
                >
                  <RotateCcw className="h-3.5 w-3.5" /> Retry
                </Button>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {status && status.exclusions.length > 0 && (
        <Card className="space-y-3 p-5">
          <h3 className="font-display text-base font-semibold text-ink">Admin exclusions ({status.excluded_total})</h3>
          <p className="text-xs text-muted">
            Created automatically when an ingested resource is deleted or a queued submission is rejected. Re-runs
            never recreate these items unless you allow them again.
          </p>
          <ul className="divide-y divide-line">
            {status.exclusions.map((exclusion) => (
              <li key={exclusion.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-xs">
                <div className="min-w-0">
                  <p className="font-medium text-ink">{exclusion.title ?? exclusion.source_url ?? exclusion.file_hash}</p>
                  <p className="mt-0.5 text-muted">
                    {exclusion.reason ?? "Excluded"} · {timeAgo(exclusion.created_at)}
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={busy === "item"}
                  onClick={() => void allowRetry({ exclusionId: exclusion.id })}
                >
                  <Undo2 className="h-3.5 w-3.5" /> Allow re-ingest
                </Button>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Card className="space-y-3 p-5">
        <h3 className="font-display text-base font-semibold text-ink">Recent runs</h3>
        {!status || status.runs.length === 0 ? (
          <p className="text-xs text-muted">No ingestion batches have been committed yet. Start with a dry run above.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="text-muted">
                <tr className="border-b border-line">
                  <th className="py-2 pr-3 font-medium">Started</th>
                  <th className="py-2 pr-3 font-medium">Status</th>
                  <th className="py-2 pr-3 font-medium">Results</th>
                  <th className="py-2 font-medium">Remaining</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {status.runs.map((run) => (
                  <tr key={run.id}>
                    <td className="py-2 pr-3 whitespace-nowrap text-muted" title={formatDateTime(run.started_at)}>
                      {timeAgo(run.started_at)} · {run.trigger_source}
                    </td>
                    <td className="py-2 pr-3">
                      <Badge variant={run.status === "success" ? "success" : run.status === "failed" ? "danger" : "warning"}>
                        {run.status}
                      </Badge>
                    </td>
                    <td className="py-2 pr-3 text-muted">
                      +{run.inserted_count} pub · {run.queued_count} rev · ={run.duplicate_count} dup · !
                      {run.quarantined_count} quar
                      {run.error_code ? ` · ${run.error_code}` : ""}
                    </td>
                    <td className="py-2 text-ink">{run.remaining_count}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
