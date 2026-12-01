import test from 'node:test';
import assert from 'node:assert/strict';
import {
  verdictForAccuracy,
  buildPlacementSummary,
  hasDiagnosticEvidence,
  weakestTopicFromProgress,
  DIAGNOSTIC_MIN_TOPIC_ANSWERS,
} from '../diagnostic-placement';
import type { Topic, TopicProgress } from '@/types';

test('verdictForAccuracy maps accuracy bands', () => {
  assert.equal(verdictForAccuracy(0.95), 'strong');
  assert.equal(verdictForAccuracy(0.8), 'strong');
  assert.equal(verdictForAccuracy(0.79), 'developing');
  assert.equal(verdictForAccuracy(0.5), 'developing');
  assert.equal(verdictForAccuracy(0.49), 'weak');
  assert.equal(verdictForAccuracy(0), 'weak');
});

test('buildPlacementSummary flags weakest topic by rank then accuracy', () => {
  const summary = buildPlacementSummary({
    t1: { correct: 4, total: 5 },   // strong
    t2: { correct: 1, total: 4 },   // weak, 25%
    t3: { correct: 2, total: 4 },   // developing
  });
  assert.equal(summary.weakestTopicId, 't2');
  assert.equal(summary.topics.length, 3);
  assert.ok(summary.overallAccuracy > 0 && summary.overallAccuracy < 1);
});

test('buildPlacementSummary ties break toward lower accuracy', () => {
  const summary = buildPlacementSummary({
    a: { correct: 1, total: 4 },  // weak 25%
    b: { correct: 1, total: 5 },  // weak 20% → weakest
  });
  assert.equal(summary.weakestTopicId, 'b');
});

test('buildPlacementSummary ignores topics below the minimum answer count', () => {
  const summary = buildPlacementSummary({
    low: { correct: 0, total: DIAGNOSTIC_MIN_TOPIC_ANSWERS - 1 },
    ok: { correct: 1, total: DIAGNOSTIC_MIN_TOPIC_ANSWERS },
  });
  assert.equal(summary.weakestTopicId, 'ok');
});

test('buildPlacementSummary with no eligible topics has null weakest', () => {
  const summary = buildPlacementSummary({ tiny: { correct: 0, total: 1 } });
  assert.equal(summary.weakestTopicId, null);
});

test('hasDiagnosticEvidence requires a diagnostic entry for the subject', () => {
  assert.equal(
    hasDiagnosticEvidence([{ mode: 'diagnostic', subjectId: 's1', date: 1 }], 's1'),
    true,
  );
  assert.equal(
    hasDiagnosticEvidence([{ mode: 'diagnostic', subjectId: 's1', date: 1 }], 's2'),
    false,
  );
  assert.equal(
    hasDiagnosticEvidence([{ mode: 'quick', subjectId: 's1', date: 1 }], 's1'),
    false,
  );
  assert.equal(hasDiagnosticEvidence([], 's1'), false);
});

function topic(id: string): Topic {
  return { id, title: id, sectionId: 'sec', content: 'x' } as unknown as Topic;
}

function progress(correct: number, total: number): TopicProgress {
  return {
    lastStudied: null,
    nextReview: null,
    lastQuizDate: null,
    quizCorrect: correct,
    quizTotal: total,
  };
}

test('weakestTopicFromProgress picks lowest accuracy with enough answers', () => {
  const topics = [topic('a'), topic('b'), topic('c')];
  const prog = {
    a: progress(5, 5),
    b: progress(2, 5),
    c: progress(1, 2), // below minimum
  };
  assert.equal(weakestTopicFromProgress(topics, prog), 'b');
});

test('weakestTopicFromProgress returns null when nothing qualifies', () => {
  const topics = [topic('a'), topic('b')];
  const prog = { a: progress(1, 1) };
  assert.equal(weakestTopicFromProgress(topics, prog), null);
});

test('weakestTopicFromProgress prefers recentSessions when present', () => {
  const topics = [topic('a'), topic('b')];
  const withSessions = (correct: number, total: number): TopicProgress => ({
    ...progress(0, 0),
    recentSessions: [{ date: Date.now(), correct, total }],
  } as unknown as TopicProgress);
  const prog = { a: withSessions(4, 4), b: withSessions(1, 4) };
  assert.equal(weakestTopicFromProgress(topics, prog), 'b');
});
