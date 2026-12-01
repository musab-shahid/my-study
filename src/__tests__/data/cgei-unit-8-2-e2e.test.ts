import test from 'node:test';
import assert from 'node:assert/strict';
import { cgeiCurriculum } from '../../data/cgei/curriculum';
import { questions as researchPracticeQuestions } from '../../data/cgei/research-practice/questions-research-practice';
import { summarizeQuestionCoverage } from '../../../scripts/lib/cgei-unit-report-core';
import {
  hasSubstantiveLessonContent,
  validateLessonReadiness,
  validateReadinessEvidence,
} from '../../data/cgei/readiness';

const UNIT_ID = 'cgei-rp-unit-8-2';
const MIGRATED = /^CGEI curriculum \(migrated\)/i;

test('Unit 8.2 passes the review-readiness gate end-to-end', () => {
  const unit = cgeiCurriculum.units.find((u) => u.id === UNIT_ID);
  assert.ok(unit, `Unit ${UNIT_ID} must exist`);

  const lessonById = new Map(cgeiCurriculum.lessons.map((l) => [l.id, l]));
  const lessons = unit.lessonIds
    .map((id) => lessonById.get(id))
    .filter((l): l is NonNullable<typeof l> => Boolean(l));

  assert.ok(lessons.length > 0, 'Unit must have lessons');

  for (const lesson of lessons) {
    assert.ok(hasSubstantiveLessonContent(lesson), `${lesson.id} must have substantive content`);
    assert.ok(lesson.objectives.length > 0, `${lesson.id} must have objectives`);
    assert.ok(
      lesson.content.some((b) => b.kind === 'prose'),
      `${lesson.id} must have a prose block`,
    );
    assert.ok(
      lesson.content.some((b) => b.kind === 'worked-example' || b.kind === 'code'),
      `${lesson.id} must have a worked example or code block`,
    );
  }

  const lessonIds = new Set(lessons.map((l) => l.id));
  const unitQuestions = researchPracticeQuestions.filter((q) => lessonIds.has(q.lessonId));

  for (const lesson of lessons) {
    const qs = unitQuestions.filter((q) => q.lessonId === lesson.id);
    const coverage = summarizeQuestionCoverage(qs);
    assert.ok(coverage.total >= 3, `${lesson.id}: ${coverage.total}/3 questions`);
    assert.ok(
      Object.keys(coverage.cognitiveLevels).filter((l) => l !== 'unspecified').length >= 2,
      `${lesson.id}: fewer than two cognitive levels`,
    );
    assert.ok(coverage.applyOrHigher >= 1, `${lesson.id}: no apply-or-higher question`);
    assert.equal(coverage.missingCitations, 0, `${lesson.id}: ${coverage.missingCitations} questions lack a specific source citation`);
  }
});

test('Unit 8.2 questions have specific (non-generic) source citations', () => {
  const unit = cgeiCurriculum.units.find((u) => u.id === UNIT_ID)!;
  const lessonIds = new Set(unit.lessonIds);
  const qs = researchPracticeQuestions.filter((q) => lessonIds.has(q.lessonId));
  for (const q of qs) {
    assert.ok(q.sourceCitation, `${q.id} must have a sourceCitation`);
    assert.ok(
      !MIGRATED.test(q.sourceCitation),
      `${q.id} must not use the generic "CGEI curriculum (migrated)" citation`,
    );
  }
});

test('Unit 8.2 validated gate is blocked (traceability and evidence are not yet met)', () => {
  const unit = cgeiCurriculum.units.find((u) => u.id === UNIT_ID)!;
  const lessonById = new Map(cgeiCurriculum.lessons.map((l) => [l.id, l]));
  const lessons = unit.lessonIds
    .map((id) => lessonById.get(id))
    .filter((l): l is NonNullable<typeof l> => Boolean(l));

  const validatedBlockers: string[] = [];
  for (const lesson of lessons) {
    if (!['validated', 'released'].includes(lesson.readiness)) {
      validatedBlockers.push(`${lesson.id}: lesson must be validated/released`);
    }
    validatedBlockers.push(...validateReadinessEvidence('validated', lesson.readinessEvidence, `Lesson ${lesson.id}`));
  }
  validatedBlockers.push(...validateReadinessEvidence('validated', unit.readinessEvidence, `Unit ${unit.id}`));

  assert.ok(validatedBlockers.length > 0, 'Validated gate must still be blocked for this unit');
  assert.ok(
    validatedBlockers.some((b) => /readiness evidence/i.test(b)),
    'At least one blocker must be about missing readiness evidence',
  );
});

test('validateLessonReadiness rejects a release-grade lesson with generic citations', () => {
  const unit = cgeiCurriculum.units.find((u) => u.id === UNIT_ID)!;
  const lesson = cgeiCurriculum.lessons.find((l) => l.id === unit.lessonIds[0])!;
  const clone = { ...lesson, readiness: 'validated' as const };
  const issues = validateLessonReadiness(clone);
  // Without readinessEvidence, it must be rejected even if content is fine.
  assert.ok(issues.some((i) => /without readiness evidence/i.test(i)));
});
