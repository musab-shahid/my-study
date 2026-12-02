import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  ACTIVITY_EVIDENCE_SCHEMA_VERSION,
  createActivityEvidenceEventId,
  replayActivityAttempt,
  type ActivityEvidenceEvent,
} from '../activity-evidence.ts';
import {
  assistanceLevelFromCounts,
  buildPracticalCompetenceSignal,
} from '../practical-competence-signal.ts';

const context = {
  schemaVersion: ACTIVITY_EVIDENCE_SCHEMA_VERSION,
  attemptId: 'attempt-numpy-signal',
  sessionId: 'session-numpy-signal',
  activityId: 'cgei-ds-a-52-numpy',
  assessmentId: 'cgei-ds-assess-52-arrays',
  objectiveIds: ['cgei-ds-o-52-arrays'],
  activityVersion: 2,
};

const HASH_A = 'a'.repeat(64);
const HASH_B = 'b'.repeat(64);
const HASH_C = 'c'.repeat(64);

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

describe('practical competence signal', () => {
  it('labels a low-assistance successful submission as independent-leaning without calling it mastery', () => {
    const events: ActivityEvidenceEvent[] = [
      makeEvent(0, 'activity_started'),
      makeEvent(1, 'prediction_submitted', { response: 'shape is (2, 2, 3)' }),
      makeEvent(2, 'code_executed', {
        sourceSha256: HASH_A,
        outcome: 'success',
        durationMs: 120,
        runtimeVersion: 'pyodide-test',
      }),
      makeEvent(3, 'response_submitted', {
        responseType: 'shape-axis-rationale',
        value: 'axis 0 is time',
      }),
      makeEvent(4, 'activity_submitted', {
        sourceSnapshot: 'print(temperature.shape)',
        sourceSha256: HASH_A,
        responseEventIds: [createActivityEvidenceEventId(context.attemptId, 3)],
        assistance: { hintsRevealed: 0, codeRuns: 1 },
      }),
    ];

    const replay = replayActivityAttempt(events, context.attemptId);
    const signal = buildPracticalCompetenceSignal(replay);

    assert.equal(signal.submitted, true);
    assert.equal(signal.submittedWithSuccessfulRun, true);
    assert.equal(signal.independentLeaning, true);
    assert.equal(signal.assistanceLevel, 'none');
    assert.match(signal.summary, /Independent-leaning/);
    assert.match(signal.summary, /Not a mastery or proficiency claim/);
    assert.equal(signal.hintsRevealed, 0);
    assert.equal(signal.successfulRunCount, 1);
  });

  it('does not label a high-assistance submission as independent-leaning', () => {
    const events: ActivityEvidenceEvent[] = [
      makeEvent(0, 'activity_started'),
      makeEvent(1, 'hint_revealed', { hintId: 'h1', ordinal: 1 }),
      makeEvent(2, 'hint_revealed', { hintId: 'h2', ordinal: 2 }),
      makeEvent(3, 'hint_revealed', { hintId: 'h3', ordinal: 3 }),
      makeEvent(4, 'code_executed', {
        sourceSha256: HASH_B,
        outcome: 'error',
        durationMs: 40,
        runtimeVersion: 'pyodide-test',
      }),
      makeEvent(5, 'code_executed', {
        sourceSha256: HASH_C,
        outcome: 'success',
        durationMs: 90,
        runtimeVersion: 'pyodide-test',
      }),
      makeEvent(6, 'response_submitted', {
        responseType: 'missingness-rationale',
        value: 'used a mask for missing values',
      }),
      makeEvent(7, 'activity_submitted', {
        sourceSnapshot: 'print(1)',
        sourceSha256: HASH_C,
        responseEventIds: [createActivityEvidenceEventId(context.attemptId, 6)],
        assistance: { hintsRevealed: 3, codeRuns: 2 },
      }),
    ];

    const replay = replayActivityAttempt(events, context.attemptId);
    const signal = buildPracticalCompetenceSignal(replay);

    assert.equal(signal.submitted, true);
    assert.equal(signal.submittedWithSuccessfulRun, true);
    assert.equal(signal.independentLeaning, false);
    assert.equal(signal.assistanceLevel, 'heavy');
    assert.match(signal.summary, /Assisted or incomplete/);
    assert.doesNotMatch(signal.summary, /Independent-leaning/);
  });

  it('maps assistance counts to levels', () => {
    assert.equal(assistanceLevelFromCounts(0, 1), 'none');
    assert.equal(assistanceLevelFromCounts(1, 3), 'minimal');
    assert.equal(assistanceLevelFromCounts(2, 6), 'moderate');
    assert.equal(assistanceLevelFromCounts(4, 2), 'heavy');
  });
});
