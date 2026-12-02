import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  ACTIVITY_EVIDENCE_SCHEMA_VERSION,
  ActivityEvidencePersistenceError,
  MemoryActivityEvidenceLog,
  createActivityEvidenceEventId,
  replayActivityAttempt,
  validateActivityEvidenceEvent,
  type ActivityEvidenceEvent,
} from '../activity-evidence.ts';

const context = {
  schemaVersion: ACTIVITY_EVIDENCE_SCHEMA_VERSION,
  attemptId: 'attempt-numpy-1',
  sessionId: 'session-numpy-1',
  activityId: 'cgei-ds-a-52-numpy',
  assessmentId: 'cgei-ds-assess-52-arrays',
  objectiveIds: ['cgei-ds-o-52-arrays'],
  activityVersion: 1,
};

function makeEvent(
  sequence: number,
  kind: ActivityEvidenceEvent['kind'],
  fields: Record<string, unknown> = {},
): ActivityEvidenceEvent {
  return {
    ...context,
    id: createActivityEvidenceEventId(context.attemptId, sequence),
    sequence,
    occurredAt: 1_800_000_000_000 + sequence,
    kind,
    ...fields,
  } as ActivityEvidenceEvent;
}

describe('CGEI activity evidence contract', () => {
  it('uses deterministic attempt-scoped event IDs for idempotent retries', () => {
    assert.equal(createActivityEvidenceEventId('attempt-1', 0), 'attempt-1:0');
    assert.equal(createActivityEvidenceEventId('attempt-1', 4), 'attempt-1:4');
    assert.notEqual(
      createActivityEvidenceEventId('attempt-1', 0),
      createActivityEvidenceEventId('attempt-2', 0),
    );
  });

  it('validates a versioned evidence envelope with activity, assessment and objective provenance', () => {
    const event = makeEvent(0, 'activity_started');
    assert.deepEqual(validateActivityEvidenceEvent(event), { valid: true });
    const legacyStart = { ...event, schemaVersion: 1 };
    assert.deepEqual(validateActivityEvidenceEvent(legacyStart), { valid: true });
    const legacyNewResponse = {
      ...makeEvent(1, 'response_submitted', { responseType: 'shape-axis-rationale', value: 'Axis 0 indexes time.' }),
      schemaVersion: 1,
    };
    assert.equal(validateActivityEvidenceEvent(legacyNewResponse).valid, false);
    assert.deepEqual(validateActivityEvidenceEvent({
      ...event,
      objectiveIds: [],
    }), { valid: false, errors: ['missing_objectiveIds'] });
    assert.equal(validateActivityEvidenceEvent({
      ...event,
      id: 'attempt-numpy-1:-1',
      sequence: -1,
    }).valid, false);
  });

  it('validates distinct practice evidence without collapsing it into quiz correctness', () => {
    const events: ActivityEvidenceEvent[] = [
      makeEvent(0, 'activity_started'),
      makeEvent(1, 'prediction_submitted', {
        response: '(2, 2, 3)',
      }),
      makeEvent(2, 'hint_revealed', {
        hintId: 'numpy-broadcasting-hint-1',
        ordinal: 1,
      }),
      makeEvent(3, 'code_executed', {
        sourceSha256: 'a'.repeat(64),
        outcome: 'success',
        durationMs: 420,
        runtimeVersion: 'pyodide-314.0.8',
      }),
      makeEvent(4, 'response_submitted', {
        responseType: 'broadcasting-diagnosis',
        value: 'The trailing dimensions 3 and 4 are incompatible.',
      }),
      makeEvent(5, 'response_submitted', {
        responseType: 'rainfall-valid-counts',
        value: [2, 3],
      }),
      makeEvent(6, 'response_submitted', {
        responseType: 'rainfall-means',
        value: [8, 25 / 3],
      }),
      makeEvent(7, 'response_submitted', {
        responseType: 'rainfall-interpretation',
        value: 'Each station uses its own valid-month count as the denominator.',
      }),
      makeEvent(8, 'response_submitted', {
        responseType: 'shape-axis-rationale',
        value: 'Axis 0 indexes time; latitude and longitude remain.',
      }),
      makeEvent(9, 'response_submitted', {
        responseType: 'missingness-rationale',
        value: 'Exclude NaN and the fill value; each mean uses its valid count.',
      }),
      makeEvent(10, 'response_submitted', {
        responseType: 'reproducibility-rationale',
        value: 'The same seed reproduces the same generator sequence.',
      }),
      makeEvent(11, 'activity_submitted', {
        sourceSnapshot: 'import numpy as np\nprint(np.nanmean([12, 4]))',
        sourceSha256: 'b'.repeat(64),
        responseEventIds: [
          createActivityEvidenceEventId(context.attemptId, 4),
          createActivityEvidenceEventId(context.attemptId, 5),
          createActivityEvidenceEventId(context.attemptId, 6),
          createActivityEvidenceEventId(context.attemptId, 7),
          createActivityEvidenceEventId(context.attemptId, 8),
          createActivityEvidenceEventId(context.attemptId, 9),
          createActivityEvidenceEventId(context.attemptId, 10),
        ],
        assistance: { hintsRevealed: 1, codeRuns: 1 },
      }),
    ];
    for (const event of events) {
      assert.deepEqual(validateActivityEvidenceEvent(event), { valid: true });
      assert.equal('correct' in event, false);
      assert.equal('score' in event, false);
    }
  });

  it('rejects invalid runtime, digest, numeric response and source-size metadata', () => {
    const codeRun = makeEvent(0, 'code_executed', {
      sourceSha256: 'not-a-sha',
      outcome: 'success',
      durationMs: -1,
      runtimeVersion: '',
    });
    assert.equal(validateActivityEvidenceEvent(codeRun).valid, false);

    const counts = makeEvent(1, 'response_submitted', {
      responseType: 'rainfall-valid-counts',
      value: [2, Number.NaN],
    });
    assert.equal(validateActivityEvidenceEvent(counts).valid, false);

    const oversizedSubmission = makeEvent(2, 'activity_submitted', {
      sourceSnapshot: 'x'.repeat(256 * 1024 + 1),
      sourceSha256: 'c'.repeat(64),
      responseEventIds: ['attempt-numpy-1:1'],
      assistance: { hintsRevealed: 0, codeRuns: 0 },
    });
    assert.equal(validateActivityEvidenceEvent(oversizedSubmission).valid, false);
  });

  it('appends exact duplicate events once and rejects a conflicting reuse of an event ID', async () => {
    const log = new MemoryActivityEvidenceLog();
    const event = makeEvent(0, 'activity_started');
    await log.append(event);
    await log.append({ ...event });
    assert.equal(await log.count(), 1);

    await assert.rejects(
      () => log.append({ ...event, occurredAt: event.occurredAt + 1 }),
      (error: unknown) => error instanceof ActivityEvidencePersistenceError
        && error.category === 'duplicate_id_conflict',
    );
    assert.equal(await log.count(), 1);
  });

  it('keeps a batch atomic when an event ID is reused with a conflicting payload', async () => {
    const log = new MemoryActivityEvidenceLog();
    const started = makeEvent(0, 'activity_started');
    const collision = { ...started, occurredAt: started.occurredAt + 1 };
    await assert.rejects(
      () => log.appendMany([started, collision]),
      (error: unknown) => error instanceof ActivityEvidencePersistenceError
        && error.category === 'batch_conflict',
    );
    assert.equal(await log.count(), 0);
  });

  it('replays an immutable submission only when its referenced responses are present', () => {
    const counts = makeEvent(1, 'response_submitted', {
      responseType: 'rainfall-valid-counts',
      value: [2, 3],
    });
    const means = makeEvent(2, 'response_submitted', {
      responseType: 'rainfall-means',
      value: [8, 25 / 3],
    });
    const submitted = makeEvent(3, 'activity_submitted', {
      sourceSnapshot: 'import numpy as np\\nprint("submitted")',
      sourceSha256: 'e'.repeat(64),
      responseEventIds: [counts.id, means.id],
      assistance: { hintsRevealed: 2, codeRuns: 3 },
    });
    const replay = replayActivityAttempt([
      makeEvent(0, 'activity_started'),
      counts,
      means,
      submitted,
    ], context.attemptId);
    assert.equal(replay.submission?.id, submitted.id);
    assert.deepEqual(replay.submission?.responseEventIds, [counts.id, means.id]);
    assert.equal(replay.submission?.sourceSnapshot, 'import numpy as np\\nprint("submitted")');

    assert.throws(
      () => replayActivityAttempt([makeEvent(0, 'activity_started'), counts, submitted], context.attemptId),
      (error: unknown) => error instanceof ActivityEvidencePersistenceError
        && error.category === 'batch_conflict',
    );
  });

  it('replays monotonic activity-version upgrades while preserving prior event provenance', () => {
    const started = { ...makeEvent(0, 'activity_started'), schemaVersion: 1 };
    const response = {
      ...makeEvent(1, 'response_submitted', {
        responseType: 'shape-axis-rationale',
        value: 'Axis 0 indexes time.',
      }),
      schemaVersion: 2,
      activityVersion: 2,
    };
    const submitted = {
      ...makeEvent(2, 'activity_submitted', {
        sourceSnapshot: 'print("version two")',
        sourceSha256: 'c'.repeat(64),
        responseEventIds: [response.id],
        assistance: { hintsRevealed: 0, codeRuns: 1 },
      }),
      schemaVersion: 2,
      activityVersion: 2,
    };
    const replay = replayActivityAttempt([started, response, submitted], context.attemptId);
    assert.equal(replay.schemaVersion, 2);
    assert.equal(replay.activityVersion, 2);
    assert.deepEqual(replay.events.map((event) => event.activityVersion), [1, 2, 2]);
  });

  it('rejects an evidence-schema downgrade within an attempt', () => {
    const started = { ...makeEvent(0, 'activity_started'), schemaVersion: 2, activityVersion: 2 };
    const response = {
      ...makeEvent(1, 'response_submitted', {
        responseType: 'broadcasting-diagnosis',
        value: 'The trailing dimensions are incompatible.',
      }),
      schemaVersion: 1,
      activityVersion: 2,
    };
    assert.throws(
      () => replayActivityAttempt([started, response], context.attemptId),
      (error: unknown) => error instanceof ActivityEvidencePersistenceError
        && error.category === 'batch_conflict',
    );
  });

  it('rejects an activity-version downgrade within an attempt', () => {
    const started = { ...makeEvent(0, 'activity_started'), schemaVersion: 2, activityVersion: 2 };
    const response = {
      ...makeEvent(1, 'response_submitted', {
        responseType: 'shape-axis-rationale',
        value: 'Axis 0 indexes time.',
      }),
      schemaVersion: 2,
      activityVersion: 1,
    };
    assert.throws(
      () => replayActivityAttempt([started, response], context.attemptId),
      (error: unknown) => error instanceof ActivityEvidencePersistenceError
        && error.category === 'batch_conflict',
    );
  });

  it('rejects submissions that reference responses recorded after submission', () => {
    const submitted = makeEvent(1, 'activity_submitted', {
      sourceSnapshot: 'print("submitted")',
      sourceSha256: 'f'.repeat(64),
      responseEventIds: [createActivityEvidenceEventId(context.attemptId, 2)],
      assistance: { hintsRevealed: 0, codeRuns: 0 },
    });
    const laterResponse = makeEvent(2, 'response_submitted', {
      responseType: 'rainfall-valid-counts',
      value: [2, 3],
    });

    assert.throws(
      () => replayActivityAttempt([makeEvent(0, 'activity_started'), submitted, laterResponse], context.attemptId),
      (error: unknown) => error instanceof ActivityEvidencePersistenceError
        && error.category === 'batch_conflict',
    );
  });

  it('rejects duplicate response references in an immutable submission', () => {
    const submitted = makeEvent(2, 'activity_submitted', {
      sourceSnapshot: 'print("submitted")',
      sourceSha256: 'a'.repeat(64),
      responseEventIds: [
        createActivityEvidenceEventId(context.attemptId, 1),
        createActivityEvidenceEventId(context.attemptId, 1),
      ],
      assistance: { hintsRevealed: 0, codeRuns: 0 },
    });

    assert.deepEqual(validateActivityEvidenceEvent(submitted), {
      valid: false,
      errors: ['invalid_responseEventIds'],
    });
  });

  it('rejects an attempt assembled from more than one learner session', () => {
    const started = makeEvent(0, 'activity_started');
    const prediction = makeEvent(1, 'prediction_submitted', {
      sessionId: 'different-session',
      response: '(2, 2, 3)',
    });

    assert.throws(
      () => replayActivityAttempt([started, prediction], context.attemptId),
      (error: unknown) => error instanceof ActivityEvidencePersistenceError
        && error.category === 'batch_conflict',
    );
  });

  it('replays an attempt in sequence order and preserves responses, hints and execution history without scoring', async () => {
    const events = [
      makeEvent(0, 'activity_started'),
      makeEvent(1, 'hint_revealed', { hintId: 'hint-1', ordinal: 1 }),
      makeEvent(2, 'code_executed', {
        sourceSha256: 'd'.repeat(64),
        outcome: 'success',
        durationMs: 250,
        runtimeVersion: 'pyodide-314.0.8',
      }),
      makeEvent(3, 'response_submitted', {
        responseType: 'rainfall-valid-counts',
        value: [2, 3],
      }),
    ];
    const replay = replayActivityAttempt([...events].reverse(), context.attemptId);
    assert.equal(replay.activityId, context.activityId);
    assert.equal(replay.sessionId, context.sessionId);
    assert.deepEqual(replay.objectiveIds, context.objectiveIds);
    assert.deepEqual(replay.hintIds, ['hint-1']);
    assert.equal(replay.codeRuns.length, 1);
    assert.equal(replay.responses.length, 1);
    assert.equal(replay.submission, null);
    assert.equal('score' in replay, false);
    assert.equal('mastery' in replay, false);
  });

  it('adds three-station NumPy transfer responses in schema v3 without weakening schema v2', () => {
    const transferCounts = {
      ...makeEvent(0, 'response_submitted', {
        responseType: 'numpy-transfer-valid-counts',
        value: [3, 2, 3],
      }),
      schemaVersion: 3,
      activityId: 'cgei-ds-a-52-numpy-transfer',
      activityVersion: 2,
    };
    const transferMeans = {
      ...makeEvent(1, 'response_submitted', {
        responseType: 'numpy-transfer-means',
        value: [8.33, 5, 6.33],
      }),
      schemaVersion: 3,
      activityId: 'cgei-ds-a-52-numpy-transfer',
      activityVersion: 2,
    };
    assert.deepEqual(validateActivityEvidenceEvent(transferCounts), { valid: true });
    assert.deepEqual(validateActivityEvidenceEvent(transferMeans), { valid: true });

    const legacyCounts = {
      ...makeEvent(2, 'response_submitted', { responseType: 'rainfall-valid-counts', value: [2, 3] }),
      schemaVersion: 2,
    };
    const legacyMeans = {
      ...makeEvent(3, 'response_submitted', { responseType: 'rainfall-means', value: [8, 25 / 3] }),
      schemaVersion: 2,
    };
    assert.deepEqual(validateActivityEvidenceEvent(legacyCounts), { valid: true });
    assert.deepEqual(validateActivityEvidenceEvent(legacyMeans), { valid: true });

    assert.equal(validateActivityEvidenceEvent({ ...transferCounts, schemaVersion: 2 }).valid, false);
    assert.equal(validateActivityEvidenceEvent({
      ...transferCounts,
      id: createActivityEvidenceEventId(context.attemptId, 4),
      sequence: 4,
      value: [3, 2],
    }).valid, false);
    assert.equal(validateActivityEvidenceEvent({
      ...transferMeans,
      id: createActivityEvidenceEventId(context.attemptId, 5),
      sequence: 5,
      value: [8.33, 5],
    }).valid, false);
  });


  it('replays legacy schema v2 events followed by schema v3 transfer responses', () => {
    const attemptId = 'attempt-transfer-schema-upgrade';
    const makeTransferEvent = (
      sequence: number,
      schemaVersion: number,
      kind: ActivityEvidenceEvent['kind'],
      fields: Record<string, unknown> = {},
    ) => ({
      schemaVersion,
      id: createActivityEvidenceEventId(attemptId, sequence),
      sequence,
      attemptId,
      sessionId: 'session-transfer-schema-upgrade',
      activityId: 'cgei-ds-a-52-numpy-transfer',
      objectiveIds: ['cgei-ds-o-52-arrays'],
      activityVersion: 2,
      occurredAt: 1_800_000_000_000 + sequence,
      kind,
      ...fields,
    }) as ActivityEvidenceEvent;
    const started = makeTransferEvent(0, 2, 'activity_started');
    const legacyCounts = makeTransferEvent(1, 2, 'response_submitted', {
      responseType: 'rainfall-valid-counts',
      value: [2, 3],
    });
    const transferCounts = makeTransferEvent(2, 3, 'response_submitted', {
      responseType: 'numpy-transfer-valid-counts',
      value: [3, 2, 3],
    });
    const submitted = makeTransferEvent(3, 3, 'activity_submitted', {
      sourceSnapshot: 'print("transfer")',
      sourceSha256: 'd'.repeat(64),
      responseEventIds: [legacyCounts.id, transferCounts.id],
      assistance: { hintsRevealed: 0, codeRuns: 1 },
    });
    const replay = replayActivityAttempt([started, legacyCounts, transferCounts, submitted], attemptId);
    assert.equal(replay.schemaVersion, 3);
    assert.deepEqual(replay.responses.map((response) => response.value), [[2, 3], [3, 2, 3]]);
    assert.equal(replay.submission?.id, submitted.id);
  });

});
