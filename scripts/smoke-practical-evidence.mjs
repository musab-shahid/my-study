/**
 * Fixture-driven smoke for the practical evidence path.
 * Run with: npx tsx scripts/smoke-practical-evidence.mjs
 * (or node --experimental-strip-types if available).
 * Does not touch the browser or IndexedDB.
 */

import {
  MemoryActivityEvidenceLog,
  createActivityEvidenceEventId,
  ACTIVITY_EVIDENCE_SCHEMA_VERSION,
} from '../src/lib/activity-evidence.ts';
import { summarizeLearnerEvidence } from '../src/lib/learner-evidence-summary.ts';
import { NUMPY_TRANSFER_ACTIVITY } from '../src/lib/practical-retention-and-transfer.ts';
import { recommendFromPracticalSignals } from '../src/lib/adaptive-practical-recommendations.ts';
import { checkNumpyAssessmentQuality } from '../src/lib/numpy-assessment-quality.ts';

const day = 86_400_000;

function event(attemptId, activityId, sequence, kind, occurredAt, fields = {}) {
  return {
    schemaVersion: ACTIVITY_EVIDENCE_SCHEMA_VERSION,
    id: createActivityEvidenceEventId(attemptId, sequence),
    sequence,
    attemptId,
    sessionId: 'smoke-session',
    activityId,
    objectiveIds: ['cgei-ds-o-52-arrays'],
    activityVersion: 2,
    occurredAt,
    kind,
    ...fields,
  };
}

async function main() {
  const log = new MemoryActivityEvidenceLog();
  const source = [
    event('src1', 'cgei-ds-a-52-numpy', 0, 'activity_started', 0),
    event('src1', 'cgei-ds-a-52-numpy', 1, 'code_executed', 1000, {
      sourceSha256: 'a'.repeat(64),
      outcome: 'success',
      durationMs: 40,
      runtimeVersion: 'smoke',
    }),
    event('src1', 'cgei-ds-a-52-numpy', 2, 'response_submitted', 1500, {
      responseType: 'missingness-rationale',
      value: 'used a mask for missing values',
    }),
    event('src1', 'cgei-ds-a-52-numpy', 3, 'activity_submitted', 2000, {
      sourceSnapshot: 'print(1)',
      sourceSha256: 'a'.repeat(64),
      responseEventIds: [createActivityEvidenceEventId('src1', 2)],
      assistance: { hintsRevealed: 0, codeRuns: 1 },
    }),
  ];
  const transfer = [
    { ...event('xfer1', NUMPY_TRANSFER_ACTIVITY.activityId, 0, 'activity_started', 3 * day), schemaVersion: 3 },
    { ...event('xfer1', NUMPY_TRANSFER_ACTIVITY.activityId, 1, 'code_executed', 3 * day + 1000, {
      sourceSha256: 'b'.repeat(64),
      outcome: 'success',
      durationMs: 40,
      runtimeVersion: 'smoke',
    }), schemaVersion: 3 },
    { ...event('xfer1', NUMPY_TRANSFER_ACTIVITY.activityId, 2, 'response_submitted', 3 * day + 1500, {
      responseType: 'numpy-transfer-valid-counts',
      value: [3, 2, 3],
    }), schemaVersion: 3 },
    { ...event('xfer1', NUMPY_TRANSFER_ACTIVITY.activityId, 3, 'response_submitted', 3 * day + 1600, {
      responseType: 'numpy-transfer-means',
      value: [8.33, 5, 6.33],
    }), schemaVersion: 3 },
    { ...event('xfer1', NUMPY_TRANSFER_ACTIVITY.activityId, 4, 'response_submitted', 3 * day + 1700, {
      responseType: 'rainfall-interpretation',
      value: 'Each station uses its own valid-day denominator.',
    }), schemaVersion: 3 },
    { ...event('xfer1', NUMPY_TRANSFER_ACTIVITY.activityId, 5, 'activity_submitted', 3 * day + 2000, {
      sourceSnapshot: 'print(2)',
      sourceSha256: 'b'.repeat(64),
      responseEventIds: [
        createActivityEvidenceEventId('xfer1', 2),
        createActivityEvidenceEventId('xfer1', 3),
        createActivityEvidenceEventId('xfer1', 4),
      ],
      assistance: { hintsRevealed: 0, codeRuns: 1 },
    }), schemaVersion: 3 },
  ];
  await log.appendMany([...source, ...transfer]);
  const events = await log.getAll();

  const summary = summarizeLearnerEvidence(
    null,
    10,
    new Set(['t1']),
    events,
    [{ sourceActivityId: 'cgei-ds-a-52-numpy', transferActivityId: NUMPY_TRANSFER_ACTIVITY.activityId }],
  );

  const recs = recommendFromPracticalSignals(
    summary.practicalSignals,
    summary.practicalDelayedRetention,
    summary.practicalTransfer,
  );
  const quality = checkNumpyAssessmentQuality();

  console.log('--- practical evidence smoke ---');
  console.log('signals:', summary.practicalSignals.length);
  console.log('independent-leaning:', summary.practicalSignals.filter((s) => s.independentLeaning).length);
  console.log('delayed n:', summary.practicalDelayedRetention?.n);
  console.log('transfer observations:', summary.practicalTransfer?.observations);
  console.log('recommendations:', recs.map((r) => r.kind).join(', '));
  console.log('assessment allPassed (expect false):', quality.allPassed);
  console.log('separation note:', summary.separationNote);

  if (summary.practicalSignals.length !== 2) throw new Error('expected 2 signals');
  if (!summary.practicalSignals.every((s) => s.independentLeaning)) throw new Error('expected independent-leaning');
  if ((summary.practicalTransfer?.observations ?? 0) < 1) throw new Error('expected a transfer observation');
  if (quality.allPassed) throw new Error('quality checklist must still require human review');

  console.log('smoke ok');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
