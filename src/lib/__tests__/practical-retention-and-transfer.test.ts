import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  ACTIVITY_EVIDENCE_SCHEMA_VERSION,
  createActivityEvidenceEventId,
  type ActivityEvidenceEvent,
} from '../activity-evidence.ts';
import {
  computePracticalDelayedRetention,
  computePracticalTransferStats,
  NUMPY_TRANSFER_ACTIVITY,
} from '../practical-retention-and-transfer.ts';

const base = {
  schemaVersion: ACTIVITY_EVIDENCE_SCHEMA_VERSION,
  sessionId: 'session-1',
  assessmentId: 'assess-1',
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

function independentAttempt(
  attemptId: string,
  activityId: string,
  startAt: number,
): ActivityEvidenceEvent[] {
  return [
    event(attemptId, activityId, 0, 'activity_started', startAt),
    event(attemptId, activityId, 1, 'code_executed', startAt + 1000, {
      sourceSha256: 'a'.repeat(64),
      outcome: 'success',
      durationMs: 50,
      runtimeVersion: 'test',
    }),
    event(attemptId, activityId, 2, 'response_submitted', startAt + 1500, {
      responseType: 'missingness-rationale',
      value: 'used a mask for missing values',
    }),
    event(attemptId, activityId, 3, 'activity_submitted', startAt + 2000, {
      sourceSnapshot: 'print(1)',
      sourceSha256: 'a'.repeat(64),
      responseEventIds: [createActivityEvidenceEventId(attemptId, 2)],
      assistance: { hintsRevealed: 0, codeRuns: 1 },
    }),
  ];
}

function assistedAttempt(
  attemptId: string,
  activityId: string,
  startAt: number,
): ActivityEvidenceEvent[] {
  return [
    event(attemptId, activityId, 0, 'activity_started', startAt),
    event(attemptId, activityId, 1, 'hint_revealed', startAt + 500, { hintId: 'h1', ordinal: 1 }),
    event(attemptId, activityId, 2, 'hint_revealed', startAt + 600, { hintId: 'h2', ordinal: 2 }),
    event(attemptId, activityId, 3, 'hint_revealed', startAt + 700, { hintId: 'h3', ordinal: 3 }),
    event(attemptId, activityId, 4, 'code_executed', startAt + 1000, {
      sourceSha256: 'b'.repeat(64),
      outcome: 'success',
      durationMs: 50,
      runtimeVersion: 'test',
    }),
    event(attemptId, activityId, 5, 'response_submitted', startAt + 1500, {
      responseType: 'missingness-rationale',
      value: 'used a mask for missing values',
    }),
    event(attemptId, activityId, 6, 'activity_submitted', startAt + 2000, {
      sourceSnapshot: 'print(1)',
      sourceSha256: 'b'.repeat(64),
      responseEventIds: [createActivityEvidenceEventId(attemptId, 5)],
      assistance: { hintsRevealed: 3, codeRuns: 1 },
    }),
  ];
}

describe('practical delayed retention and transfer', () => {
  it('counts only independent-leaning submissions after the delay threshold', () => {
    const day = 86_400_000;
    const events = [
      ...independentAttempt('a1', 'cgei-ds-a-52-numpy', 0),
      ...independentAttempt('a2', 'cgei-ds-a-52-numpy', 10 * day),
      ...assistedAttempt('a3', 'cgei-ds-a-52-numpy', 12 * day),
    ];

    const stats = computePracticalDelayedRetention(events, 7);
    assert.equal(stats.n, 1);
    assert.equal(stats.uniqueActivities, 1);
    assert.match(stats.note, /Not a mastery/);
  });

  it('returns zero when no independent-leaning submission meets the delay', () => {
    const events = [
      ...independentAttempt('a1', 'cgei-ds-a-52-numpy', 0),
      ...assistedAttempt('a2', 'cgei-ds-a-52-numpy', 10 * 86_400_000),
    ];
    const stats = computePracticalDelayedRetention(events, 7);
    assert.equal(stats.n, 0);
  });

  it('counts transfer when an independent-leaning transfer follows a source', () => {
    const day = 86_400_000;
    const events = [
      ...independentAttempt('src1', 'cgei-ds-a-52-numpy', 0),
      ...independentAttempt('xfer1', NUMPY_TRANSFER_ACTIVITY.activityId, 2 * day),
    ];

    const stats = computePracticalTransferStats(
      events,
      [{ sourceActivityId: 'cgei-ds-a-52-numpy', transferActivityId: NUMPY_TRANSFER_ACTIVITY.activityId }],
      1,
    );
    assert.equal(stats.observations, 1);
    assert.equal(stats.independentLeaningOnTransfer, 1);
    assert.equal(stats.uniqueSourceActivities, 1);
    assert.match(stats.note, /Not a mastery/);
  });

  it('counts each transfer attempt once against its latest qualifying source attempt', () => {
    const day = 86_400_000;
    const sourceActivityId = 'cgei-ds-a-52-numpy';
    const transferActivityId = NUMPY_TRANSFER_ACTIVITY.activityId;
    const events = [
      ...independentAttempt('src1', sourceActivityId, 0),
      ...independentAttempt('src2', sourceActivityId, 5 * day),
      ...independentAttempt('xfer1', transferActivityId, 7 * day),
      ...independentAttempt('xfer2', transferActivityId, 9 * day),
    ];
    const pair = { sourceActivityId, transferActivityId };

    const stats = computePracticalTransferStats(events, [pair, pair], 1);
    assert.equal(stats.observations, 2);
    assert.equal(stats.independentLeaningOnTransfer, 2);
    assert.deepEqual(
      stats.observationDetails.map(({ sourceAttemptId, transferAttemptId }) => ({
        sourceAttemptId,
        transferAttemptId,
      })),
      [
        { sourceAttemptId: 'src2', transferAttemptId: 'xfer1' },
        { sourceAttemptId: 'src2', transferAttemptId: 'xfer2' },
      ],
    );
  });

  it('uses the latest strictly earlier source and includes the exact minimum-delay boundary', () => {
    const day = 86_400_000;
    const sourceActivityId = 'cgei-ds-a-52-numpy';
    const transferActivityId = NUMPY_TRANSFER_ACTIVITY.activityId;
    const events = [
      ...independentAttempt('src-old', sourceActivityId, 0),
      ...independentAttempt('src-latest', sourceActivityId, 4 * day),
      ...independentAttempt('src-future', sourceActivityId, 6 * day),
      ...independentAttempt('xfer-boundary', transferActivityId, 5 * day),
    ];

    const stats = computePracticalTransferStats(
      events,
      [{ sourceActivityId, transferActivityId }],
      1,
    );
    assert.equal(stats.observations, 1);
    assert.equal(stats.observationDetails[0].sourceAttemptId, 'src-latest');
    assert.equal(stats.observationDetails[0].transferAttemptId, 'xfer-boundary');
    assert.equal(stats.observationDetails[0].delayDays, 1);
  });

  it('counts a transfer attempt once even when distinct configured pairs qualify it', () => {
    const sourceA = 'cgei-ds-a-52-numpy';
    const sourceB = 'cgei-ds-a-53-functions';
    const transfer = NUMPY_TRANSFER_ACTIVITY.activityId;
    const events = [
      ...independentAttempt('source-a', sourceA, 0),
      ...independentAttempt('source-b', sourceB, 0),
      ...independentAttempt('transfer-one', transfer, 2 * 86_400_000),
    ];

    const stats = computePracticalTransferStats(events, [
      { sourceActivityId: sourceA, transferActivityId: transfer },
      { sourceActivityId: sourceB, transferActivityId: transfer },
    ]);

    assert.equal(stats.observations, 2);
    assert.equal(stats.independentLeaningOnTransfer, 1);
    assert.deepEqual(
      stats.observationDetails.map(({ sourceActivityId, transferAttemptId }) => ({
        sourceActivityId,
        transferAttemptId,
      })),
      [
        { sourceActivityId: sourceA, transferAttemptId: 'transfer-one' },
        { sourceActivityId: sourceB, transferAttemptId: 'transfer-one' },
      ],
    );
  });

  it('does not treat simultaneous source and transfer submissions as preceding', () => {
    const sourceActivityId = 'cgei-ds-a-52-numpy';
    const transferActivityId = NUMPY_TRANSFER_ACTIVITY.activityId;
    const events = [
      ...independentAttempt('source-same-time', sourceActivityId, 0),
      ...independentAttempt('transfer-same-time', transferActivityId, 0),
    ];

    const stats = computePracticalTransferStats(
      events,
      [{ sourceActivityId, transferActivityId }],
      0,
    );
    assert.equal(stats.observations, 0);
    assert.deepEqual(stats.observationDetails, []);
  });

  it('breaks equal-time source ties deterministically by attempt ID', () => {
    const day = 86_400_000;
    const sourceActivityId = 'cgei-ds-a-52-numpy';
    const transferActivityId = NUMPY_TRANSFER_ACTIVITY.activityId;
    const events = [
      ...independentAttempt('src-z', sourceActivityId, 0),
      ...independentAttempt('src-a', sourceActivityId, 0),
      ...independentAttempt('xfer1', transferActivityId, 2 * day),
    ];

    const stats = computePracticalTransferStats(
      events,
      [{ sourceActivityId, transferActivityId }],
      1,
    );
    assert.equal(stats.observations, 1);
    assert.equal(stats.observationDetails[0].sourceAttemptId, 'src-a');
  });

  it('ignores assisted transfer attempts', () => {
    const day = 86_400_000;
    const events = [
      ...independentAttempt('src1', 'cgei-ds-a-52-numpy', 0),
      ...assistedAttempt('xfer1', NUMPY_TRANSFER_ACTIVITY.activityId, 2 * day),
    ];

    const stats = computePracticalTransferStats(
      events,
      [{ sourceActivityId: 'cgei-ds-a-52-numpy', transferActivityId: NUMPY_TRANSFER_ACTIVITY.activityId }],
      1,
    );
    assert.equal(stats.observations, 0);
  });

  it('exposes a NumPy transfer activity definition that reuses the evidence contract', () => {
    assert.equal(NUMPY_TRANSFER_ACTIVITY.sourceActivityId, 'cgei-ds-a-52-numpy');
    assert.equal(NUMPY_TRANSFER_ACTIVITY.objectiveIds[0], 'cgei-ds-o-52-arrays');
    assert.match(NUMPY_TRANSFER_ACTIVITY.starterPrompt, /np\.array/);
    assert.match(NUMPY_TRANSFER_ACTIVITY.description, /not a mastery claim/);
  });
});
