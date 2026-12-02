import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  ACTIVITY_EVIDENCE_SCHEMA_VERSION,
  createActivityEvidenceEventId,
  type ActivityEvidenceEvent,
} from '../activity-evidence.ts';
import { summarizeLearnerEvidence } from '../learner-evidence-summary.ts';
import { NUMPY_TRANSFER_ACTIVITY } from '../practical-retention-and-transfer.ts';

const base = {
  schemaVersion: ACTIVITY_EVIDENCE_SCHEMA_VERSION,
  sessionId: 's1',
  assessmentId: 'a1',
  objectiveIds: ['cgei-ds-o-52-arrays'],
  activityVersion: 2,
};

function event(
  attemptId: string,
  activityId: string,
  sequence: number,
  kind: ActivityEvidenceEvent['kind'],
  occurredAt: number,
  fields: Record<string, unknown> = {},
): ActivityEvidenceEvent {
  return {
    ...base,
    id: createActivityEvidenceEventId(attemptId, sequence),
    sequence,
    attemptId,
    activityId,
    occurredAt,
    kind,
    ...fields,
  } as ActivityEvidenceEvent;
}

describe('learner evidence summary', () => {
  it('keeps quiz readiness and practical signals separate', () => {
    const events: ActivityEvidenceEvent[] = [
      event('att1', 'cgei-ds-a-52-numpy', 0, 'activity_started', 1),
      event('att1', 'cgei-ds-a-52-numpy', 1, 'code_executed', 2, {
        sourceSha256: 'c'.repeat(64),
        outcome: 'success',
        durationMs: 10,
        runtimeVersion: 't',
      }),
      event('att1', 'cgei-ds-a-52-numpy', 2, 'response_submitted', 3, {
        responseType: 'missingness-rationale',
        value: 'used a mask for missing values',
      }),
      event('att1', 'cgei-ds-a-52-numpy', 3, 'activity_submitted', 4, {
        sourceSnapshot: 'print(1)',
        sourceSha256: 'c'.repeat(64),
        responseEventIds: [createActivityEvidenceEventId('att1', 2)],
        assistance: { hintsRevealed: 0, codeRuns: 1 },
      }),
    ];

    const summary = summarizeLearnerEvidence(null, 10, new Set(['t1']), events, [
      { sourceActivityId: 'cgei-ds-a-52-numpy', transferActivityId: NUMPY_TRANSFER_ACTIVITY.activityId },
    ]);

    assert.equal(summary.quizReadiness, null);
    assert.equal(summary.practicalSignals.length, 1);
    assert.equal(summary.practicalSignals[0].independentLeaning, true);
    assert.ok(summary.practicalDelayedRetention);
    assert.ok(summary.practicalTransfer);
    assert.match(summary.separationNote, /reported separately/);
    assert.match(summary.separationNote, /not mastery/);
  });
});
