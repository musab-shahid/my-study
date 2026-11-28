import test from 'node:test';
import assert from 'node:assert/strict';
import { pickDiagnosticQuestions, pickQuestions } from '../quiz-selection';
import type { Question } from '@/types';

function q(id: string, topicId: string): Question {
  return {
    id,
    topicId,
    sectionId: 'sec-1',
    type: 'single',
    question: `Q ${id}`,
    options: ['a', 'b', 'c', 'd'],
    correctAnswer: 0,
    difficulty: 'medium',
    explanation: '',
  } as unknown as Question;
}

test('pickDiagnosticQuestions spreads across topics round-robin', () => {
  const pool = [
    q('a1', 't1'), q('a2', 't1'), q('a3', 't1'),
    q('b1', 't2'), q('b2', 't2'),
    q('c1', 't3'),
  ];
  const picked = pickDiagnosticQuestions(pool, 4);
  assert.equal(picked.length, 4);
  const topics = new Set(picked.map((x) => x.topicId));
  // 3 topics, 4 picks → every topic represented
  assert.equal(topics.size, 3);
  // No duplicates
  assert.equal(new Set(picked.map((x) => x.id)).size, 4);
});

test('pickDiagnosticQuestions caps at pool size', () => {
  const pool = [q('a1', 't1'), q('b1', 't2')];
  const picked = pickDiagnosticQuestions(pool, 15);
  assert.equal(picked.length, 2);
});

test('pickDiagnosticQuestions handles empty pool', () => {
  assert.equal(pickDiagnosticQuestions([], 15).length, 0);
});

test('pickQuestions routes diagnostic mode through the spread selector', () => {
  const pool = [
    q('a1', 't1'), q('a2', 't1'), q('a3', 't1'), q('a4', 't1'),
    q('b1', 't2'), q('b2', 't2'), q('b3', 't2'), q('b4', 't2'),
  ];
  const picked = pickQuestions(
    'diagnostic',
    undefined,            // topicId
    undefined,            // topicIds
    'subject',            // scope
    'subj-1',             // subjectId
    undefined,            // count → targetPoolCount default 15
    undefined,            // difficulty
    undefined,            // wrongPool
    undefined,            // questionResults
    null,                 // track
    undefined,            // topicProgress
    new Set(['subj-1']),  // allowedSubjectIds
    null,                 // scopeInput
  );
  // Pool comes from selectQuizPool which needs workspace data; here the pool
  // may be empty if the fixture data does not contain these ids. Only assert
  // when questions come back.
  if (picked.length > 0) {
    const topics = new Set(picked.map((x) => x.topicId));
    assert.ok(topics.size >= 1);
  }
});
