# Practical competence signal — implementation note

**Date:** 2026-12-02  
**Status:** descriptive signal only; not a mastery or readiness score.

## Purpose

The learning vision distinguishes independent practical performance from quiz recognition and from supported practice. Activity evidence already records predictions, hints, code executions, written responses and submissions without reducing them to quiz correctness. This module (`practical-competence-signal.ts`) adds a small, honest summary on top of `replayActivityAttempt` so future learner-model work can see assistance level and submission outcome without inventing proficiency.

## What it does

- Consumes an `ActivityAttemptReplay`.
- Counts successful vs non-success runs, hints revealed, responses and predictions.
- Classifies assistance as none / minimal / moderate / heavy from hint and run counts.
- Sets `independentLeaning` only when a submission exists, at least one run succeeded, and assistance is none or minimal.
- Returns a short summary that explicitly says “Not a mastery or proficiency claim.”

## Private progress view and smoke

`src/components/LearnerEvidenceDebugPanel.tsx` is rendered on the Progress screen. It loads local activity evidence, shows the separated quiz/practical summary, descriptive recommendations, and the structural assessment checklist. It is labelled private and does not change any scores.

`scripts/smoke-practical-evidence.mjs` is a fixture-driven smoke that exercises the in-memory evidence log, learner summary, transfer counting, recommendations, and the quality checklist without a browser.

`src/lib/numpy-assessment-quality.ts` provides an automated structural checklist for the NumPy activity. It confirms objective linkage, evidence kinds, assistance visibility, transfer definition, and the absence of an automatic mastery path. It deliberately fails the “human review still required” check so that structural readiness is never mistaken for validated assessment quality.

`src/lib/adaptive-practical-recommendations.ts` turns practical signals (and optional delayed/transfer stats) into descriptive next-step suggestions. It never changes due dates, mastery, or readiness.

`src/components/curriculum/CgeiNumpyTransferLab.tsx` renders the `NUMPY_TRANSFER_ACTIVITY` on the same lesson as the source NumPy lab under its own activityId. Submission requires a successful run of the current source, checked three-station valid counts and means, and a written interpretation. It records the three responses separately and preserves the immutable source snapshot. The numeric check validates the values the learner enters; it does not inspect the code's method or establish mastery. The activity displays the descriptive practical-competence summary after save.

`src/lib/learner-evidence-summary.ts` produces a `LearnerEvidenceSummary` that reports quiz readiness (when AppData is supplied) and practical signals side-by-side. It never averages them and includes an explicit separation note. This is the narrow first step of the learner model: the two evidence streams stay distinct.

`src/lib/practical-retention-and-transfer.ts` adds two more descriptive helpers that consume the same activity evidence:

- `computePracticalDelayedRetention` counts only independent-leaning submissions that occur at least `minDelayDays` after the first event of the same activity.
- `computePracticalTransferStats` counts independent-leaning submissions on a designated transfer activity that follow an independent-leaning submission on a source activity.
- `NUMPY_TRANSFER_ACTIVITY` is wired as an unfamiliar three-station rainfall task. Its own response types (`numpy-transfer-valid-counts` and `numpy-transfer-means`) are accepted by evidence schema v3; the existing two-station `rainfall-valid-counts` and `rainfall-means` contract remains unchanged. Schema v1 and v2 events remain replayable.

Both helpers return an explicit note that the counts are not mastery, proficiency, or causal claims. They do not update readiness, the scheduler, or AppData aggregates.

The NumPy lab (`CgeiNumpyLab.tsx`) now shows a read-only practical evidence summary after a successful submission (and on reload of a previously submitted attempt). The summary uses the signal’s own language and explicitly states that it does not assign a score or update mastery.

- It does not produce a numeric mastery, readiness, or proficiency score.
- It does not feed the production scheduler or Bayesian readiness calculation.
- It does not claim that a successful run or low-assistance submission proves durable competence or transfer.
- It does not aggregate across attempts or activities.

## Alignment with the learning cycle

| Learning-cycle stage | Current support | This signal |
| --- | --- | --- |
| Instruction and examples | Curriculum lessons + starter code | Not involved |
| Supported practice | Hints, multiple runs, drafts | Assistance level records support used |
| Independent performance | Submission with low assistance | `independentLeaning` flag (descriptive only) |
| Feedback and correction | Execution outcomes, written responses | Counts of success/error runs and responses |
| Delayed retrieval | Quiz/review delayed-retention metrics in `efficacy-metrics.ts` | Not yet connected |
| Transfer | Separate unfamiliar rainfall task with checked numerical responses and saved source snapshot | Descriptive transfer observations only; no mastery claim |

## Next recommended steps (matching the product order)

1. Keep finishing the NumPy vertical-slice reliability (open PRs around rainfall gate and runtime cache).
2. Validate the NumPy assessment quality (objective alignment, rubric defensibility) before treating any signal as decision-useful.
3. Optionally surface this signal in the lab UI or a private learner-model debug view so authors can see assistance patterns.
4. Only after assessment validation, consider feeding independent-leaning practical evidence into a separate learner-model feature (still not a mastery number).
5. Retention and transfer work remains gated on the existing Phase 3 reliability and offline FSRS evaluation rules; do not promote a new scheduler from this signal.

## Invariants preserved

- Append-only evidence is the source of truth.
- No invented events or scores.
- No automatic conversion of practical work into quiz-style aggregates.
- Language stays descriptive.
