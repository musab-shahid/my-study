import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { computeReadiness, rankScoreGainOpportunities, READINESS_MIN_ATTEMPTS } from '../readiness.ts';
import type { AppData } from '../../types.ts';

const empty: AppData = {
  studiedTopics: [],
  topicProgress: {},
  questionResults: {},
  quizHistory: [],
  lastOpenedTopic: '',
};

describe('readiness', () => {
  it('empty data keeps the uniform prior: prior-dominated score, zero confidence', () => {
    const scope = new Set<string>(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j']);
    const r = computeReadiness(empty, 10, scope);
    // 100 * (0.25*0 + 0.75*0.5) = 37.5 — prior-dominated by design; the UI
    // gates display on evidenceSufficient so a cold start never reads as data.
    assert.equal(r.score, 38);
    assert.equal(r.coveragePct, 0);
    // Uniform prior: mean 0.5, and P(accuracy >= 80%) = 0.2 analytically —
    // which is why the UI gates the number on evidenceSufficient.
    assert.equal(r.competence.mean, 0.5);
    assert.ok(Math.abs(r.probMastered - 0.2) < 1e-9);
    assert.equal(r.evidenceSufficient, false);
  });

  it('rises with study + mastery-shaped progress', () => {
    const scope = new Set(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j']);
    const data: AppData = {
      ...empty,
      studiedTopics: ['a', 'b', 'c', 'd', 'e'],
      topicProgress: {
        a: { lastStudied: null, nextReview: null, lastQuizDate: null, quizCorrect: 8, quizTotal: 10 },
        b: { lastStudied: null, nextReview: null, lastQuizDate: null, quizCorrect: 9, quizTotal: 10 },
        c: { lastStudied: null, nextReview: null, lastQuizDate: null, quizCorrect: 7, quizTotal: 10 },
      },
    };
    const r = computeReadiness(data, 10, scope);
    assert.ok(r.score > 20);
    assert.equal(r.coveragePct, 50);
    assert.ok(r.probMastered > 0);
    assert.equal(r.evidenceSufficient, true);
  });

  it('mastery counting uses the Bayesian bar, not the 3-attempts/80% rule', () => {
    const scope = new Set(['x']);
    // 3/3 = 100% raw but only a weak posterior; must NOT count as mastered.
    const weakEvidence: AppData = {
      ...empty,
      topicProgress: {
        x: { lastStudied: null, nextReview: null, lastQuizDate: null, quizCorrect: 3, quizTotal: 3 },
      },
    };
    const weak = computeReadiness(weakEvidence, 1, scope);
    assert.equal(weak.masteryPct, 0);

    // 88/100 clears the 90% confidence bar for P(accuracy >= 80%).
    const strongEvidence: AppData = {
      ...empty,
      topicProgress: {
        x: { lastStudied: null, nextReview: null, lastQuizDate: null, quizCorrect: 88, quizTotal: 100 },
      },
    };
    const strong = computeReadiness(strongEvidence, 1, scope);
    assert.equal(strong.masteryPct, 100);
  });

  it('marks evidence insufficient below the attempt floor', () => {
    const scope = new Set(['a']);
    const data: AppData = {
      ...empty,
      topicProgress: {
        a: { lastStudied: null, nextReview: null, lastQuizDate: null, quizCorrect: 2, quizTotal: 2 },
      },
    };
    const r = computeReadiness(data, 1, scope);
    assert.equal(r.evidenceSufficient, false);
    assert.equal(READINESS_MIN_ATTEMPTS, 5);
  });

  it('coverage alone cannot dominate the score when quiz evidence is absent', () => {
    const scope = new Set(['a', 'b', 'c', 'd']);
    const data: AppData = {
      ...empty,
      studiedTopics: ['a', 'b', 'c', 'd'],
    };
    const r = computeReadiness(data, 4, scope);
    // Coverage-only: 100 * (0.25*1 + 0.75*0.5) = 62.5 — recall half stays at the prior.
    assert.equal(r.score, 63);
    assert.equal(r.accuracyPct, 0);
    assert.equal(r.evidenceSufficient, false);
  });

  it('rankScoreGainOpportunities prefers low accuracy with attempts', () => {
    const data: AppData = {
      ...empty,
      studiedTopics: ['weak', 'ok'],
      topicProgress: {
        weak: { lastStudied: null, nextReview: null, lastQuizDate: null, quizCorrect: 2, quizTotal: 10 },
        ok: { lastStudied: null, nextReview: null, lastQuizDate: null, quizCorrect: 9, quizTotal: 10 },
      },
    };
    const rows = rankScoreGainOpportunities(data, new Set(['weak', 'ok']), 2);
    assert.ok(rows.length >= 1);
    assert.equal(rows[0].topicId, 'weak');
  });
});
