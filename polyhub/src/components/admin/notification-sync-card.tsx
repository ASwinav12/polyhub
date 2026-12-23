"use client";

import { useState } from "react";
import { ExternalLink, FileSearch, RefreshCw, Rss, Undo2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Alert, Spinner } from "@/components/ui/feedback";
import { Field, Input, Select } from "@/components/ui/form";
import { useToast } from "@/components/ui/toast";
import {
  DEFAULT_SYNC_COOLDOWN_MINUTES,
  SBTE_LISTING_PAGE_URL,
  SYNC_SETTING_KEYS,
  type NotificationSyncExclusion,
  type NotificationSyncMode,
  type NotificationSyncRun,
  type NotificationSyncSettings,
} from "@/lib/sbte/shared";
import { createClient } from "@/lib/supabase/client";
import type { AppRole } from "@/lib/types";
import { formatDateTime, friendlyError, timeAgo } from "@/lib/utils";

type DryRunPreview = {
  parsed: number;
  newCount: number;
  changedCount: number;
  unchangedCount: number;
  mode: NotificationSyncMode;
  items: {
    externalId: string;
    title: string;
    category: string;
    publishedOn: string | null;
    referenceNo: string | null;
    sourceUrl: string;
  }[];
};

const TRIGGER_LABELS: Record<string, string> = {
  cron: "Scheduled",
  admin: "Manual",
  external: "External",
};

const SETTING_DESCRIPTIONS = {
  [SYNC_SETTING_KEYS.enabled]: "Allow scheduled SBTE Kerala notification sync runs",
  [SYNC_SETTING_KEYS.mode]:
    "auto_publish publishes allowlisted SBTE circulars immediately; review queues them as pending",
  [SYNC_SETTING_KEYS.cooldownMinutes]: "Minimum minutes between scheduled SBTE sync runs",
} as const;

export function NotificationSyncCard({
  runs,
  exclusions,
  settings,
  role,
  onDone,
}: {
  runs: NotificationSyncRun[];
  exclusions: NotificationSyncExclusion[];
  settings: NotificationSyncSettings;
  role: AppRole;
  onDone: () => void;
}) {
  const { toast } = useToast();
  const [busy, setBusy] = useState<"sync" | "preview" | "settings" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<DryRunPreview | null>(null);
  const [cooldownInput, setCooldownInput] = useState(String(settings.cooldownMinutes));

  const lastRun = runs[0] ?? null;
  const lastSuccess = runs.find((run) => run.status === "success") ?? null;

  async function callSync(body: { force?: boolean; dryRun?: boolean }) {
    setError(null);
    setBusy(body.dryRun ? "preview" : "sync");
    try {
      const response = await fetch("/api/notifications/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = (await response.json()) as Record<string, unknown>;
      if (body.dryRun) {
        if (!response.ok) {
          setError(String(data.message ?? "Preview failed."));
          setPreview(null);
          return;
        }
        setPreview(data as unknown as DryRunPreview);
        return;
      }
      if (!response.ok) {
        const message = String(data.message ?? "Sync failed.");
        setError(message);
        toast({ title: "SBTE sync failed", description: message, variant: "error" });
        onDone();
        return;
      }
      if (data.status === "locked") {
        toast({ title: "A sync is already running", description: "Try again in a moment.", variant: "default" });
        return;
      }
      const inserted = Number(data.inserted ?? 0);
      const updated = Number(data.updated ?? 0);
      const adopted = Number(data.adopted ?? 0);
      const unchanged = Number(data.unchanged ?? 0);
      toast({
        title: "SBTE sync complete",
        description: `${inserted} new · ${updated} updated · ${adopted} matched · ${unchanged} unchanged${
          data.mode === "review" ? " (queued for review)" : ""
        }`,
        variant: "success",
      });
      onDone();
    } catch {
      setError("Could not reach the sync endpoint. Check your connection and try again.");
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
      description: SETTING_DESCRIPTIONS[key as keyof typeof SETTING_DESCRIPTIONS],
    });
    setBusy(null);
    if (saveError) {
      console.error("Sync setting save failed:", saveError);
      setError(friendlyError(saveError));
      return;
    }
    toast({ title: "Sync settings saved", variant: "success" });
    onDone();
  }

  async function allowResync(exclusion: NotificationSyncExclusion) {
    const supabase = createClient();
    const { error: deleteError } = await supabase
      .from("notification_sync_exclusions")
      .delete()
      .eq("source_name", exclusion.source_name)
      .eq("external_id", exclusion.external_id);
    if (deleteError) {
      toast({ title: "Could not remove exclusion", description: friendlyError(deleteError), variant: "error" });
      return;
    }
    toast({ title: "Item will be picked up on the next sync", variant: "success" });
    onDone();
  }

  const parsedCooldown = Number(cooldownInput);
  const cooldownDirty =
    cooldownInput.trim() !== "" &&
    Number.isInteger(parsedCooldown) &&
    parsedCooldown >= 0 &&
    parsedCooldown <= 1440 &&
    parsedCooldown !== settings.cooldownMinutes;

  return (
    <Card className="space-y-4 border-brand/25 p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <Rss className="h-4 w-4 text-brand" />
            <h2 className="font-display text-base font-semibold text-ink">Live SBTE Kerala sync</h2>
            <Badge variant={settings.enabled ? "success" : "warning"}>
              {settings.enabled ? "Enabled" : "Paused"}
            </Badge>
            <Badge variant="neutral">
              {settings.mode === "auto_publish" ? "Auto-publish" : "Review queue"}
            </Badge>
          </div>
          <p className="mt-1 text-xs text-muted">
            Pulls the newest circulars from the official SBTE Information Corner, deduplicates by attachment ID and
            circular reference, and never resurrects rejected or deleted items.
          </p>
        </div>
        <a
          href={SBTE_LISTING_PAGE_URL}
          target="_blank"
          rel="noopener noreferrer nofollow"
          className="inline-flex items-center gap-1 text-xs font-medium text-brand hover:underline"
        >
          Open SBTE portal <ExternalLink className="h-3 w-3" />
        </a>
      </div>

      <div className="grid gap-3 rounded-xl border border-line bg-surface-2 p-3 text-xs text-muted sm:grid-cols-3">
        <div>
          <p className="font-medium text-ink">Last run</p>
          <p className="mt-0.5">
            {lastRun ? (
              <>
                <time dateTime={lastRun.started_at} title={formatDateTime(lastRun.started_at)}>
                  {timeAgo(lastRun.started_at)}
                </time>{" "}
                · {TRIGGER_LABELS[lastRun.trigger_source] ?? lastRun.trigger_source} ·{" "}
                <span className={lastRun.status === "failed" ? "font-medium text-danger" : "text-success"}>
                  {lastRun.status}
                </span>
              </>
            ) : (
              "No sync has run yet"
            )}
          </p>
        </div>
        <div>
          <p className="font-medium text-ink">Last result</p>
          <p className="mt-0.5">
            {lastRun && lastRun.status === "success"
              ? `+${lastRun.inserted_count} new · ${lastRun.updated_count} updated · ${lastRun.unchanged_count} unchanged`
              : lastSuccess
                ? `Last healthy sync ${timeAgo(lastSuccess.finished_at)}`
                : "—"}
          </p>
        </div>
        <div>
          <p className="font-medium text-ink">Exclusions</p>
          <p className="mt-0.5">
            {exclusions.length === 0
              ? "None — all upstream items eligible"
              : `${exclusions.length} item${exclusions.length === 1 ? "" : "s"} blocked from re-sync`}
          </p>
        </div>
      </div>

      {lastRun?.status === "failed" && (
        <Alert variant="warning" title={`Last sync failed (${lastRun.error_code ?? "upstream_error"})`}>
          <p>{lastRun.error_message}</p>
          {lastRun.error_code === "upstream_format_changed" && (
            <p className="mt-1">
              Existing notifications were left untouched. Check the SBTE page markup and update the selectors in{" "}
              <code className="font-mono">src/lib/sbte/parse.ts</code> (run <code className="font-mono">npm run test:sbte</code>).
            </p>
          )}
        </Alert>
      )}

      {runs.length === 0 && (
        <Alert variant="info" title="First-time setup">
          Apply migration <code className="font-mono">20261205000100_live_sbte_notifications.sql</code> (
          <code className="font-mono">npm run db:migrate</code>), register the cron secret with{" "}
          <code className="font-mono">npm run db:set-sync-secret -- --generate</code>, and set{" "}
          <code className="font-mono">CRON_SECRET</code> in your hosting environment. Admins can always sync manually below.
        </Alert>
      )}

      {error && <Alert variant="error">{error}</Alert>}

      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" disabled={busy !== null} onClick={() => void callSync({ force: true })}>
          {busy === "sync" ? <Spinner /> : <RefreshCw className="h-4 w-4" />}
          Sync now
        </Button>
        <Button
          size="sm"
          variant="secondary"
          disabled={busy !== null}
          onClick={() => void callSync({ dryRun: true })}
        >
          {busy === "preview" ? <Spinner /> : <FileSearch className="h-4 w-4" />}
          Preview upstream (dry run)
        </Button>
        <span className="text-xs text-muted">Manual syncs are limited to once per minute to stay polite to SBTE.</span>
      </div>

      {preview && (
        <div className="rounded-xl border border-line bg-surface-2 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-medium text-ink">
              Dry run: {preview.parsed} parsed · {preview.newCount} new · {preview.changedCount} changed ·{" "}
              {preview.unchangedCount} unchanged
            </p>
            <Button size="sm" variant="ghost" onClick={() => setPreview(null)}>
              Dismiss
            </Button>
          </div>
          <p className="mt-1 text-xs text-muted">
            Nothing was written. Current mode: {preview.mode === "auto_publish" ? "auto-publish" : "review queue"}.
          </p>
          <ul className="mt-3 space-y-2">
            {preview.items.map((item) => (
              <li key={item.externalId} className="text-xs">
                <a
                  href={item.sourceUrl}
                  target="_blank"
                  rel="noopener noreferrer nofollow"
                  className="font-medium text-ink hover:text-brand"
                >
                  {item.title}
                </a>
                <span className="text-muted">
                  {" "}
                  · {item.publishedOn ?? "undated"} · {item.category}
                  {item.referenceNo ? ` · ${item.referenceNo}` : ""}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {role === "super_admin" ? (
        <div className="grid gap-3 border-t border-line pt-4 sm:grid-cols-3">
          <Field label="Scheduled sync" htmlFor="sync-enabled">
            <Select
              id="sync-enabled"
              value={settings.enabled ? "true" : "false"}
              disabled={busy !== null}
              onChange={(event) => void saveSetting(SYNC_SETTING_KEYS.enabled, event.target.value === "true")}
            >
              <option value="true">Enabled</option>
              <option value="false">Paused</option>
            </Select>
          </Field>
          <Field label="Ingestion mode" htmlFor="sync-mode">
            <Select
              id="sync-mode"
              value={settings.mode}
              disabled={busy !== null}
              onChange={(event) => void saveSetting(SYNC_SETTING_KEYS.mode, event.target.value)}
            >
              <option value="auto_publish">Auto-publish official SBTE items</option>
              <option value="review">Queue as pending for admin review</option>
            </Select>
          </Field>
          <Field label={`Cooldown (min, default ${DEFAULT_SYNC_COOLDOWN_MINUTES})`} htmlFor="sync-cooldown">
            <div className="flex gap-2">
              <Input
                id="sync-cooldown"
                type="number"
                min={0}
                max={1440}
                value={cooldownInput}
                onChange={(event) => setCooldownInput(event.target.value)}
              />
              <Button
                type="button"
                size="sm"
                variant="secondary"
                disabled={!cooldownDirty || busy !== null}
                onClick={() => void saveSetting(SYNC_SETTING_KEYS.cooldownMinutes, parsedCooldown)}
              >
                Save
              </Button>
            </div>
          </Field>
        </div>
      ) : (
        <p className="border-t border-line pt-3 text-xs text-muted">
          Cooldown: {settings.cooldownMinutes} min between scheduled runs. Only a super admin can change sync settings.
        </p>
      )}

      {exclusions.length > 0 && (
        <details className="border-t border-line pt-3 text-xs">
          <summary className="cursor-pointer font-medium text-ink">
            Excluded from sync ({exclusions.length})
          </summary>
          <ul className="mt-2 space-y-2">
            {exclusions.map((item) => (
              <li
                key={`${item.source_name}:${item.external_id}`}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-surface-2 px-3 py-2"
              >
                <div className="min-w-0">
                  <p className="truncate font-medium text-ink">{item.title ?? item.external_id}</p>
                  <p className="text-muted">
                    {item.reason ?? "Excluded"} · {timeAgo(item.created_at)}
                  </p>
                </div>
                <Button size="sm" variant="ghost" onClick={() => void allowResync(item)}>
                  <Undo2 className="h-3.5 w-3.5" /> Allow re-sync
                </Button>
              </li>
            ))}
          </ul>
        </details>
      )}

      {runs.length > 1 && (
        <details className="border-t border-line pt-3 text-xs">
          <summary className="cursor-pointer font-medium text-ink">Recent runs ({runs.length})</summary>
          <ul className="mt-2 space-y-1.5 text-muted">
            {runs.map((run) => (
              <li key={run.id} className="flex flex-wrap justify-between gap-2">
                <span>
                  {formatDateTime(run.started_at)} · {TRIGGER_LABELS[run.trigger_source] ?? run.trigger_source}
                </span>
                <span className={run.status === "failed" ? "text-danger" : "text-ink"}>
                  {run.status === "failed"
                    ? (run.error_code ?? "failed")
                    : `+${run.inserted_count} / ~${run.updated_count} / =${run.unchanged_count}${
                        run.adopted_count ? ` / ↔${run.adopted_count}` : ""
                      }${run.duration_ms !== null ? ` (${(run.duration_ms / 1000).toFixed(1)}s)` : ""}`}
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </Card>
  );
}
