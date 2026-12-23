import type { IngestionSourceId } from "@/lib/ingestion/config";
import type { IngestionRunRecord } from "@/lib/ingestion/shared";
import {
  MIRRORED_DIPLOMA_REVISIONS,
  NOTES_REVISIONS,
  type MirroredDiplomaRevision,
  type RevisionScheme,
} from "@/lib/revisions";

export type ExhaustiveStep = {
  id: string;
  label: string;
  source: IngestionSourceId;
  revision: RevisionScheme;
  kind: "mirrored" | "board_papers";
};

/**
 * Ordered per-(source, revision) steps so every batch discovers from exactly one
 * manifest/index instead of re-crawling WPTC's 10s robots-delay subpages while
 * draining SITTTR / POLY PMNA queues. 2019 (Part-Time P) intentionally has no
 * separate manifest: full-time Rev 2015 PDFs are never relabelled as Part-Time.
 */
export const EXHAUSTIVE_MIRROR_STEPS: ExhaustiveStep[] = [
  ...MIRRORED_DIPLOMA_REVISIONS.map(
    (rev): ExhaustiveStep => ({
      id: `sitttr-${rev}`,
      label: `SITTTR official syllabi, model papers & lab manuals · Rev ${rev}`,
      source: "sitttr_official",
      revision: rev,
      kind: "mirrored",
    }),
  ),
  ...NOTES_REVISIONS.map(
    (rev): ExhaustiveStep => ({
      id: `notes-${rev}`,
      label: `POLY PMNA study notes · Rev ${rev}`,
      source: "polypmna_notes",
      revision: rev as MirroredDiplomaRevision,
      kind: "mirrored",
    }),
  ),
  {
    id: "nss-2021",
    label: "NSS Polytechnic Pandalam board papers · Rev 2021",
    source: "nss_pandalam",
    revision: "2021",
    kind: "board_papers",
  },
];

export const WPTC_STEP: ExhaustiveStep = {
  id: "wptc-2021",
  label: "WPTC Kayamkulam board papers · Rev 2021 (10s robots crawl delay)",
  source: "wptc_kayamkulam",
  revision: "2021",
  kind: "board_papers",
};

export const MAX_BATCHES_PER_STEP = 250;

export function buildExhaustiveSteps(includeWptc: boolean): ExhaustiveStep[] {
  return includeWptc ? [...EXHAUSTIVE_MIRROR_STEPS, WPTC_STEP] : [...EXHAUSTIVE_MIRROR_STEPS];
}

/**
 * Detects a live run committed by a DIFFERENT actor (another admin / CLI /
 * scheduler) while this exhaustive loop is running. Postgres only holds its
 * advisory lock inside each individual plan/commit RPC, so two concurrent
 * clients would otherwise both claim the same `discovered` rows between
 * plan and commit.
 *
 * Identity is checked by `actor_id` first: every run row records who started
 * it, so runs by this admin (this tab's own batches, however they are
 * tracked) can never be mistaken for an external run. The own/prior id sets
 * and the session-start watermark remain as fallbacks for runs without an
 * actor (cron / bearer-token syncs).
 */
export function detectExternalRunOverlap(options: {
  runs: readonly Pick<IngestionRunRecord, "id" | "started_at" | "status" | "dry_run" | "actor_id">[];
  ownRunIds: ReadonlySet<string>;
  priorRunIds: ReadonlySet<string>;
  sessionStartedAtMs: number;
  currentActorId?: string | null;
  clockSkewMs?: number;
}): { id: string; started_at: string; status: string } | null {
  const thresholdMs = options.sessionStartedAtMs - (options.clockSkewMs ?? 30_000);
  for (const run of options.runs) {
    if (options.ownRunIds.has(run.id) || options.priorRunIds.has(run.id)) continue;
    if (options.currentActorId && run.actor_id === options.currentActorId) continue;
    if (run.dry_run || run.status === "dry_run" || run.status === "locked") continue;
    const startedMs = Date.parse(run.started_at);
    if (Number.isFinite(startedMs) && startedMs >= thresholdMs) {
      return { id: run.id, started_at: run.started_at, status: run.status };
    }
  }
  return null;
}

export type StepProgress = {
  /** Latest `remaining` reported by /api/ingestion/run for this (source, revision). */
  remaining: number | null;
  /** True only when a batch response confirmed remaining === 0. */
  drained: boolean;
};

/**
 * Counts retryable queue rows (status='discovered' or status='failed' with
 * attempts < 3) that belong to the selected exhaustive steps. Quarantined,
 * exhausted-failed, duplicate, published and excluded rows are NOT eligible.
 */
export function countEligibleRetryableItems(
  rows: readonly { ingestion_source: string; revision: string | null }[],
  steps: readonly ExhaustiveStep[],
): { total: number; byStep: Record<string, number> } {
  const byStep: Record<string, number> = Object.fromEntries(steps.map((s) => [s.id, 0]));
  for (const row of rows) {
    const step = steps.find(
      (s) => s.source === row.ingestion_source && s.revision === (row.revision ?? "2021"),
    );
    if (step) byStep[step.id] += 1;
  }
  return { total: Object.values(byStep).reduce((sum, n) => sum + n, 0), byStep };
}

/**
 * Sync is complete ONLY when it was neither aborted nor stopped, every selected
 * step observed remaining === 0 without stalling/hitting the batch cap, and an
 * independent read of the queue table confirms zero eligible retryable rows.
 */
export function evaluateExhaustiveCompletion(options: {
  steps: readonly ExhaustiveStep[];
  progress: Readonly<Record<string, StepProgress | undefined>>;
  eligiblePending: number | null;
  aborted: boolean;
  stopped: boolean;
}): { complete: boolean; trackedRemaining: number; unfinishedStepIds: string[] } {
  const unfinishedStepIds: string[] = [];
  let trackedRemaining = 0;
  for (const step of options.steps) {
    const p = options.progress[step.id];
    if (p?.remaining !== null && p?.remaining !== undefined && p.remaining > 0) {
      trackedRemaining += p.remaining;
    }
    if (!p?.drained || p.remaining === null || p.remaining > 0) unfinishedStepIds.push(step.id);
  }
  const verifiedEmpty = options.eligiblePending === 0;
  return {
    complete: !options.aborted && !options.stopped && unfinishedStepIds.length === 0 && verifiedEmpty,
    trackedRemaining,
    unfinishedStepIds,
  };
}
