"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ExternalLink, FileSearch, FolderSync, Play, RotateCcw, ShieldAlert, Undo2 } from "lucide-react";
import { RESOURCE_PATH } from "@/components/admin/admin-helpers";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Alert, EmptyState, Spinner } from "@/components/ui/feedback";
import { Field, Input, Select } from "@/components/ui/form";
import { useToast } from "@/components/ui/toast";
import { INGESTION_SOURCES, INGESTION_SOURCE_IDS, MAX_BATCH_LIMIT, type IngestionSourceId } from "@/lib/ingestion/config";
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

export function AdminIngestionPanel({ role, onDone }: { role: AppRole; onDone: () => void }) {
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

  const refreshStatus = useCallback(async () => {
    const { data, error: rpcError } = await createClient().rpc("resource_ingestion_status");
    applyStatus(data, rpcError);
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

  async function callRun(dryRun: boolean) {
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
              disabled={busy !== null}
              onClick={() => void callRun(true)}
            >
              {busy === "preview" ? <Spinner /> : <FileSearch className="h-4 w-4" />}
              Preview (dry run)
            </Button>
            <Button type="button" disabled={busy !== null} onClick={() => void callRun(false)}>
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
