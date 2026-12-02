import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { checkNumpyAssessmentQuality } from '../numpy-assessment-quality.ts';

describe('NumPy assessment quality checklist', () => {
  it('passes structural checks and still requires human review', () => {
    const report = checkNumpyAssessmentQuality();
    assert.equal(report.activityId, 'cgei-ds-a-52-numpy');
    assert.equal(report.allPassed, false);
    assert.ok(report.checks.some((c) => c.id === 'human-review-still-required' && !c.passed));
    assert.match(report.disclaimer, /human-review/);
  });
});
