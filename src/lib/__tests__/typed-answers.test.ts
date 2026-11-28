import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { gradeAnswer, normalizeTypedAnswer, selectionsValidForQuestion, typedAnswerIndex } from '../quiz-session.ts';
import type { Question } from '../../types.ts';

function fillBlank(overrides: Partial<Question> = {}): Question {
  return {
    id: 'fb-1',
    sectionId: 'section-1' as Question['sectionId'],
    topicId: 'topic-1',
    difficulty: 'medium',
    type: 'fill_blank',
    question: 'Complete: as fit as a ___.',
    options: ['fiddle', 'horse', 'ox', 'drum'],
    correctAnswer: 0,
    explanation: 'As fit as a fiddle.',
    ...overrides,
  };
}

describe('normalizeTypedAnswer', () => {
  it('trims, lowercases, collapses whitespace, and strips trailing punctuation', () => {
    assert.equal(normalizeTypedAnswer('  Fiddle  '), 'fiddle');
    assert.equal(normalizeTypedAnswer('Sen   Slope.'), 'sen slope');
    assert.equal(normalizeTypedAnswer('MEDIAN!'), 'median');
  });
});

describe('typedAnswerIndex', () => {
  it('maps an exact (normalized) match to its option index', () => {
    assert.equal(typedAnswerIndex(fillBlank(), 'horse'), 1);
    assert.equal(typedAnswerIndex(fillBlank(), '  FIDDLE '), 0);
  });

  it('returns null for empty/whitespace input or option-less questions', () => {
    assert.equal(typedAnswerIndex(fillBlank(), '   '), null);
    assert.equal(typedAnswerIndex(fillBlank(), ''), null);
    assert.equal(typedAnswerIndex(fillBlank({ options: [] }), 'fiddle'), null);
  });

  it('records a non-correct index on a miss so the stored selection stays valid', () => {
    const idx = typedAnswerIndex(fillBlank(), 'airplane');
    assert.ok(idx !== null && idx !== 0);
    const q = fillBlank();
    assert.equal(gradeAnswer(q, [idx!]), false);
    assert.ok(selectionsValidForQuestion(q, [idx!]));
  });
});

describe('typed fill_blank grading through the existing channel', () => {
  it('grades the mapped index correctly', () => {
    const q = fillBlank();
    assert.equal(gradeAnswer(q, [typedAnswerIndex(q, 'fiddle')!]), true);
    assert.equal(gradeAnswer(q, [typedAnswerIndex(q, 'ox')!]), false);
  });
});
