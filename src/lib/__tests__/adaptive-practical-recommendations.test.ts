import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { recommendFromPracticalSignals } from '../adaptive-practical-recommendations.ts';
import type { PracticalCompetenceSignal } from '../practical-competence-signal.ts';

function signal(partial: Partial<PracticalCompetenceSignal>): PracticalCompetenceSignal {
  return {
    attemptId: 'a',
    activityId: 'cgei-ds-a-52-numpy',
    objectiveIds: ['cgei-ds-o-52-arrays'],
    submitted: true,
    submittedWithSuccessfulRun: true,
    successfulRunCount: 1,
    errorRunCount: 0,
    hintsRevealed: 0,
    totalCodeRuns: 1,
    responseCount: 1,
    predictionCount: 1,
    assistanceLevel: 'none',
    independentLeaning: true,
    summary: 'test',
    ...partial,
  };
}

describe('adaptive practical recommendations', () => {
  it('suggests starting when no signals exist', () => {
    const recs = recommendFromPracticalSignals([]);
    assert.equal(recs[0].kind, 'continue-supported-practice');
    assert.match(recs[0].title, /Start/);
  });

  it('suggests more support after heavy assistance', () => {
    const recs = recommendFromPracticalSignals([
      signal({ assistanceLevel: 'heavy', independentLeaning: false, hintsRevealed: 4 }),
    ]);
    assert.ok(recs.some((r) => r.kind === 'continue-supported-practice'));
  });

  it('suggests transfer after an independent-leaning submission', () => {
    const recs = recommendFromPracticalSignals([signal({})]);
    assert.ok(recs.some((r) => r.kind === 'try-transfer'));
  });

  it('suggests delayed retrieval when independent work exists but no delayed count', () => {
    const recs = recommendFromPracticalSignals(
      [signal({})],
      { n: 0, uniqueActivities: 0, minDelayDays: 7, note: 'test' },
    );
    assert.ok(recs.some((r) => r.kind === 'schedule-delayed-retrieval'));
  });
});
