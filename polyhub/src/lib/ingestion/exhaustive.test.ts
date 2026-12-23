import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  EXHAUSTIVE_MIRROR_STEPS,
  WPTC_STEP,
  buildExhaustiveSteps,
  countEligibleRetryableItems,
  detectExternalRunOverlap,
  evaluateExhaustiveCompletion,
  type StepProgress,
} from "./exhaustive";

const T0 = Date.parse("2026-12-06T17:30:00.000Z");

describe("buildExhaustiveSteps", () => {
  it("orders SITTTR -> POLY PMNA notes -> NSS and appends WPTC only when opted in", () => {
    const base = buildExhaustiveSteps(false);
    assert.deepEqual(
      base.map((s) => s.id),
      ["sitttr-2015", "sitttr-2021", "sitttr-2026", "notes-2021", "notes-2026", "nss-2021"],
    );
    assert.equal(base.at(-1)?.id, "nss-2021");
    const withWptc = buildExhaustiveSteps(true);
    assert.equal(withWptc.length, EXHAUSTIVE_MIRROR_STEPS.length + 1);
    assert.equal(withWptc.at(-1)?.id, WPTC_STEP.id);
  });
});

describe("detectExternalRunOverlap", () => {
  const own = new Set(["own-1"]);
  const prior = new Set(["prior-1"]);

  it("flags a new non-dry-run run committed by another session after start", () => {
    const conflict = detectExternalRunOverlap({
      runs: [
        { id: "other-1", started_at: "2026-12-06T17:30:05.000Z", status: "partial", dry_run: false, actor_id: "someone-else" },
        { id: "own-1", started_at: "2026-12-06T17:30:04.000Z", status: "success", dry_run: false, actor_id: "me" },
      ],
      ownRunIds: own,
      priorRunIds: prior,
      sessionStartedAtMs: T0,
      currentActorId: "me",
    });
    assert.equal(conflict?.id, "other-1");
  });

  it("ignores our own runs, prior historical runs and dry-run previews", () => {
    const conflict = detectExternalRunOverlap({
      runs: [
        { id: "own-1", started_at: "2026-12-06T17:30:04.000Z", status: "success", dry_run: false, actor_id: "me" },
        { id: "preview-1", started_at: "2026-12-06T17:30:06.000Z", status: "dry_run", dry_run: true, actor_id: "me" },
        { id: "prior-1", started_at: "2026-12-06T17:29:58.000Z", status: "partial", dry_run: false, actor_id: "me" },
        { id: "old-1", started_at: "2026-12-06T17:00:00.000Z", status: "partial", dry_run: false, actor_id: "me" },
      ],
      ownRunIds: own,
      priorRunIds: prior,
      sessionStartedAtMs: T0,
      currentActorId: "me",
    });
    assert.equal(conflict, null);
  });

  it("never flags runs by the current actor, even when their ids were not tracked", () => {
    // Regression: the loop paused on its own batches because identity was
    // inferred from run-id sets + timestamps instead of who ran the batch.
    const conflict = detectExternalRunOverlap({
      runs: [
        { id: "untracked-own-1", started_at: "2026-12-06T17:33:12.000Z", status: "success", dry_run: false, actor_id: "me" },
        { id: "untracked-own-2", started_at: "2026-12-06T17:34:01.000Z", status: "success", dry_run: false, actor_id: "me" },
      ],
      ownRunIds: new Set(),
      priorRunIds: new Set(),
      sessionStartedAtMs: T0,
      currentActorId: "me",
    });
    assert.equal(conflict, null);
  });

  it("still flags actor-less (cron / bearer) and other-actor runs after start", () => {
    const conflict = detectExternalRunOverlap({
      runs: [
        { id: "cron-1", started_at: "2026-12-06T17:31:00.000Z", status: "success", dry_run: false, actor_id: null },
      ],
      ownRunIds: new Set(),
      priorRunIds: new Set(),
      sessionStartedAtMs: T0,
      currentActorId: "me",
    });
    assert.equal(conflict?.id, "cron-1");
  });
});

describe("countEligibleRetryableItems", () => {
  it("counts only retryable rows whose (source, revision) belongs to selected steps", () => {
    const rows = [
      { ingestion_source: "sitttr_official", revision: "2015" },
      { ingestion_source: "sitttr_official", revision: "2015" },
      { ingestion_source: "sitttr_official", revision: "2021" },
      { ingestion_source: "wptc_kayamkulam", revision: "2021" },
      { ingestion_source: "polypmna_notes", revision: "2019" },
    ];
    const withoutWptc = countEligibleRetryableItems(rows, buildExhaustiveSteps(false));
    assert.equal(withoutWptc.total, 3);
    assert.equal(withoutWptc.byStep["sitttr-2015"], 2);
    assert.equal(withoutWptc.byStep["sitttr-2021"], 1);

    const withWptc = countEligibleRetryableItems(rows, buildExhaustiveSteps(true));
    assert.equal(withWptc.total, 4);
    assert.equal(withWptc.byStep["wptc-2021"], 1);
  });
});

describe("evaluateExhaustiveCompletion", () => {
  const steps = buildExhaustiveSteps(false);
  const allDrained: Record<string, StepProgress> = Object.fromEntries(
    steps.map((s) => [s.id, { remaining: 0, drained: true }]),
  );

  it("is complete only when all steps drained and independent queue read is 0", () => {
    const res = evaluateExhaustiveCompletion({
      steps,
      progress: allDrained,
      eligiblePending: 0,
      aborted: false,
      stopped: false,
    });
    assert.equal(res.complete, true);
    assert.equal(res.unfinishedStepIds.length, 0);
  });

  it("never claims complete when a step stalled, hit batch cap, has remaining > 0, or queue read finds rows", () => {
    const stalled = evaluateExhaustiveCompletion({
      steps,
      progress: { ...allDrained, "sitttr-2015": { remaining: 252, drained: false } },
      eligiblePending: 252,
      aborted: false,
      stopped: false,
    });
    assert.equal(stalled.complete, false);
    assert.equal(stalled.trackedRemaining, 252);
    assert.deepEqual(stalled.unfinishedStepIds, ["sitttr-2015"]);

    const batchCap = evaluateExhaustiveCompletion({
      steps,
      progress: { ...allDrained, "notes-2021": { remaining: 0, drained: false } },
      eligiblePending: 1,
      aborted: false,
      stopped: false,
    });
    assert.equal(batchCap.complete, false);

    const unverified = evaluateExhaustiveCompletion({
      steps,
      progress: allDrained,
      eligiblePending: null,
      aborted: false,
      stopped: false,
    });
    assert.equal(unverified.complete, false, "unverified queue state must not be called complete");

    const stopped = evaluateExhaustiveCompletion({
      steps,
      progress: allDrained,
      eligiblePending: 0,
      aborted: false,
      stopped: true,
    });
    assert.equal(stopped.complete, false, "manual stop is not reported as sync complete");
  });
});
