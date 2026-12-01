/**
 * Pure quiz-session contracts: request integrity, draft validation, option permutations,
 * and answer integrity against restored questions.
 */
import type { DifficultyFilter, PracticeMode, Question, TimeLimitSetting } from '../types.ts';
import type { ScopeInput } from './track-scope.ts';
import { sectionMap } from '../data/sections.ts';
import { getTopic } from '../data/topics.ts';
import { contentEligibleForScope } from './track-scope.ts';
import { isTrackId, type TrackId } from '../data/tracks.ts';
import { applyOptionOrderPure, isValidOptionPermutation } from './quiz-option-order.ts';
export { applyOptionOrderPure, isValidOptionPermutation } from './quiz-option-order.ts';

export type QuizSessionSnapshot = {
  trackId: TrackId;
  examId: string | null;
  allowedSubjectIds: string[];
  scopeInput: ScopeInput;
};

export type QuizRequest = {
  mode: PracticeMode;
  topicId?: string;
  topicIds?: string[];
  scope?: 'subject' | 'all';
  subjectId?: string;
  count?: number | 'all';
  difficulty?: DifficultyFilter;
  wrongPool?: boolean;
  timeLimit?: TimeLimitSetting;
};

export type QuizRequestValidation =
  | { ok: true; request: QuizRequest }
  | { ok: false; reason: string };

const VALID_MODES = new Set(['topic', 'quick', 'mock', 'review', 'challenge', 'diagnostic']);
const VALID_SCOPES = new Set(['subject', 'all']);
const VALID_DIFFICULTIES = new Set(['easy', 'medium', 'hard', 'any']);

/** Fail-closed request coherence (no workspace yet). */
export function validateQuizRequest(params: QuizRequest): QuizRequestValidation {
  if (params.scope === 'subject') {
    if (!params.subjectId || params.subjectId === '') {
      return { ok: false, reason: 'scope=subject requires a non-empty subjectId' };
    }
  }
  if (params.mode === 'topic') {
    if (!params.topicId || params.topicId === '') {
      return { ok: false, reason: 'mode=topic requires topicId' };
    }
  }
  if (params.topicIds !== undefined && params.topicIds.length === 0) {
    return { ok: false, reason: 'topicIds is empty — not general practice' };
  }
  if (params.topicIds && params.topicIds.length > 0) {
    const unique = [...new Set(params.topicIds)];
    if (unique.length !== params.topicIds.length) {
      return { ok: true, request: { ...params, topicIds: unique } };
    }
  }
  return { ok: true, request: params };
}

export type SavedAnswerRecord = {
  questionId: string;
  correct: boolean;
  selectedIndices: number[];
  confidence?: 1 | 2 | 3;
  latencyMs?: number;
  submittedAt?: number;
  optionOrder?: number[];
  chosenOption?: string;
};

export type SavedReviewAttemptRecord = SavedAnswerRecord & {
  optionOrder: number[];
  questionIndex: number;
};

export type SavedDraftShape = {
  optionOrderVersion?: 1;
  questionIds: string[];
  optionOrders?: number[][];
  answers: SavedAnswerRecord[];
  reviewAttempts?: SavedReviewAttemptRecord[];
  reviewSessionId?: string;
  elapsedSeconds?: number;
  currentIdx: number;
  mode: PracticeMode;
  topicId?: string;
  topicIds?: string[];
  scope?: 'subject' | 'all';
  subjectId?: string;
  count?: number | 'all';
  difficulty?: DifficultyFilter;
  timeLimit?: TimeLimitSetting;
  wrongPool?: boolean;
  track?: string | null;
  examId?: string | null;
};

export type DraftValidation =
  | { ok: true; draft: SavedDraftShape }
  | { ok: false; reason: string };

function isNonEmptyString(v: unknown): v is string {
  return typeof v === 'string' && v.length > 0;
}

/**
 * Structural draft validation (no live question bank required).
 * Re-queued question ids may repeat; aggregate answer records remain unique.
 */
export function validateDraftShape(raw: unknown): DraftValidation {
  if (!raw || typeof raw !== 'object') return { ok: false, reason: 'not-object' };
  const p = raw as Record<string, unknown>;

  if (!Array.isArray(p.questionIds) || p.questionIds.length === 0) {
    return { ok: false, reason: 'empty-question-ids' };
  }
  const questionIds: string[] = [];
  const seenQ = new Set<string>();
  const questionIdCounts = new Map<string, number>();
  for (const id of p.questionIds) {
    if (typeof id !== 'string' || id === '') return { ok: false, reason: 'bad-question-id' };
    // A high-confidence miss can be re-queued once, so at most two copies are valid.
    const count = (questionIdCounts.get(id) ?? 0) + 1;
    if (count > 2) return { ok: false, reason: 'question-requeued-too-many-times' };
    questionIdCounts.set(id, count);
    seenQ.add(id);
    questionIds.push(id);
  }

  if (!Array.isArray(p.answers)) return { ok: false, reason: 'answers-not-array' };
  const seenAns = new Set<string>();
  const answers: SavedAnswerRecord[] = [];
  for (const a of p.answers) {
    if (!a || typeof a !== 'object') return { ok: false, reason: 'bad-answer' };
    const ar = a as Record<string, unknown>;
    if (typeof ar.questionId !== 'string' || !seenQ.has(ar.questionId)) {
      return { ok: false, reason: 'answer-unknown-question' };
    }
    if (seenAns.has(ar.questionId)) {
      return { ok: false, reason: 'duplicate-answer-record' };
    }
    seenAns.add(ar.questionId);
    if (typeof ar.correct !== 'boolean') return { ok: false, reason: 'answer-correct-type' };
    if (!Array.isArray(ar.selectedIndices)) return { ok: false, reason: 'answer-indices' };
    const selectedIndices: number[] = [];
    for (const idx of ar.selectedIndices) {
      if (typeof idx !== 'number' || !Number.isInteger(idx) || idx < 0) {
        return { ok: false, reason: 'answer-index-range' };
      }
      selectedIndices.push(idx);
    }
    const optionOrder = ar.optionOrder;
    if (optionOrder !== undefined && (!Array.isArray(optionOrder) || optionOrder.some((n) => typeof n !== 'number' || !Number.isInteger(n) || n < 0) || new Set(optionOrder).size !== optionOrder.length)) {
      return { ok: false, reason: 'answer-option-order' };
    }
    if (ar.confidence !== undefined && ![1, 2, 3].includes(ar.confidence as number)) return { ok: false, reason: 'answer-confidence' };
    if (ar.latencyMs !== undefined && (typeof ar.latencyMs !== 'number' || !Number.isFinite(ar.latencyMs) || ar.latencyMs < 0)) return { ok: false, reason: 'answer-latency' };
    if (ar.submittedAt !== undefined && (typeof ar.submittedAt !== 'number' || !Number.isFinite(ar.submittedAt) || ar.submittedAt < 0)) return { ok: false, reason: 'answer-submitted-at' };
    if (ar.chosenOption !== undefined && typeof ar.chosenOption !== 'string') return { ok: false, reason: 'answer-chosen-option' };
    answers.push({
      questionId: ar.questionId,
      correct: ar.correct,
      selectedIndices,
      confidence: ar.confidence as 1 | 2 | 3 | undefined,
      latencyMs: ar.latencyMs as number | undefined,
      submittedAt: ar.submittedAt as number | undefined,
      optionOrder: optionOrder as number[] | undefined,
      chosenOption: ar.chosenOption as string | undefined,
    });
  }

  let reviewAttempts: SavedReviewAttemptRecord[] | undefined;
  if (p.reviewAttempts !== undefined) {
    if (!Array.isArray(p.reviewAttempts)) return { ok: false, reason: 'review-attempts-not-array' };
    reviewAttempts = [];
    const reviewAttemptCounts = new Map<string, number>();
    for (const attempt of p.reviewAttempts) {
      if (!attempt || typeof attempt !== 'object') return { ok: false, reason: 'bad-review-attempt' };
      const ar = attempt as Record<string, unknown>;
      if (typeof ar.questionId !== 'string' || !seenQ.has(ar.questionId)) {
        return { ok: false, reason: 'review-attempt-unknown-question' };
      }
      if (!Number.isInteger(ar.questionIndex) || (ar.questionIndex as number) < 0 || (ar.questionIndex as number) >= questionIds.length || questionIds[ar.questionIndex as number] !== ar.questionId) {
        return { ok: false, reason: 'review-attempt-question-index' };
      }
      const attemptCount = (reviewAttemptCounts.get(ar.questionId) ?? 0) + 1;
      if (attemptCount > Math.min(2, questionIdCounts.get(ar.questionId) ?? 0)) return { ok: false, reason: 'review-attempt-requeued-too-many-times' };
      reviewAttemptCounts.set(ar.questionId, attemptCount);
      if (typeof ar.correct !== 'boolean' || !Array.isArray(ar.selectedIndices)) {
        return { ok: false, reason: 'bad-review-attempt-outcome' };
      }
      const selectedIndices: number[] = [];
      for (const idx of ar.selectedIndices) {
        if (typeof idx !== 'number' || !Number.isInteger(idx) || idx < 0) {
          return { ok: false, reason: 'review-attempt-index-range' };
        }
        selectedIndices.push(idx);
      }
      if (ar.confidence !== undefined && ![1, 2, 3].includes(ar.confidence as number)) {
        return { ok: false, reason: 'review-attempt-confidence' };
      }
      if (ar.latencyMs !== undefined && (typeof ar.latencyMs !== 'number' || !Number.isFinite(ar.latencyMs) || ar.latencyMs < 0)) {
        return { ok: false, reason: 'review-attempt-latency' };
      }
      if (ar.submittedAt !== undefined && (typeof ar.submittedAt !== 'number' || !Number.isFinite(ar.submittedAt) || ar.submittedAt < 0)) {
        return { ok: false, reason: 'review-attempt-submitted-at' };
      }
      if (ar.chosenOption !== undefined && typeof ar.chosenOption !== 'string') return { ok: false, reason: 'review-attempt-chosen-option' };
      if (!Array.isArray(ar.optionOrder) || ar.optionOrder.some((n) => typeof n !== 'number' || !Number.isInteger(n) || n < 0) || new Set(ar.optionOrder).size !== ar.optionOrder.length) {
        return { ok: false, reason: 'review-attempt-option-order' };
      }
      reviewAttempts.push({
        questionId: ar.questionId,
        correct: ar.correct,
        selectedIndices,
        confidence: ar.confidence as 1 | 2 | 3 | undefined,
        latencyMs: ar.latencyMs as number | undefined,
        submittedAt: ar.submittedAt as number | undefined,
        optionOrder: ar.optionOrder as number[],
        questionIndex: ar.questionIndex as number,
        chosenOption: ar.chosenOption as string | undefined,
      });
    }
  }

  if (typeof p.currentIdx !== 'number' || !Number.isInteger(p.currentIdx) || p.currentIdx < 0) {
    return { ok: false, reason: 'bad-currentIdx' };
  }
  if (p.currentIdx >= questionIds.length) return { ok: false, reason: 'currentIdx-oob' };

  if (p.reviewSessionId !== undefined && (typeof p.reviewSessionId !== 'string' || p.reviewSessionId.length === 0 || p.reviewSessionId.length > 256)) {
    return { ok: false, reason: 'bad-review-session-id' };
  }

  if (p.elapsedSeconds !== undefined) {
    if (typeof p.elapsedSeconds !== 'number' || !Number.isFinite(p.elapsedSeconds) || p.elapsedSeconds < 0) {
      return { ok: false, reason: 'bad-elapsed' };
    }
  }

  if (typeof p.mode !== 'string' || !VALID_MODES.has(p.mode)) {
    return { ok: false, reason: 'invalid-mode' };
  }

  if (p.topicId !== undefined && p.topicId !== null && typeof p.topicId !== 'string') {
    return { ok: false, reason: 'bad-topicId' };
  }
  if (p.subjectId !== undefined && p.subjectId !== null && typeof p.subjectId !== 'string') {
    return { ok: false, reason: 'bad-subjectId' };
  }
  if (p.topicIds !== undefined) {
    if (!Array.isArray(p.topicIds)) return { ok: false, reason: 'bad-topicIds' };
    for (const tid of p.topicIds) {
      if (!isNonEmptyString(tid)) return { ok: false, reason: 'bad-topicIds-entry' };
    }
  }
  if (p.scope !== undefined && p.scope !== null) {
    if (typeof p.scope !== 'string' || !VALID_SCOPES.has(p.scope)) {
      return { ok: false, reason: 'bad-scope' };
    }
  }
  if (p.count !== undefined && p.count !== null) {
    if (p.count !== 'all') {
      if (typeof p.count !== 'number' || !Number.isInteger(p.count) || p.count < 1 || p.count > 500) {
        return { ok: false, reason: 'bad-count' };
      }
    }
  }
  if (p.difficulty !== undefined && p.difficulty !== null) {
    if (typeof p.difficulty !== 'string' || !VALID_DIFFICULTIES.has(p.difficulty)) {
      return { ok: false, reason: 'bad-difficulty' };
    }
  }
  if (p.wrongPool !== undefined && p.wrongPool !== null && typeof p.wrongPool !== 'boolean') {
    return { ok: false, reason: 'bad-wrongPool' };
  }
  if (p.timeLimit !== undefined && p.timeLimit !== null) {
    const tl = p.timeLimit;
    const ok =
      tl === 'none' ||
      tl === 'auto' ||
      (typeof tl === 'number' && Number.isFinite(tl) && tl > 0) ||
      (typeof tl === 'string' && tl !== '');
    if (!ok) return { ok: false, reason: 'bad-timeLimit' };
  }

  if (p.track != null && p.track !== '' && !isTrackId(String(p.track))) {
    return { ok: false, reason: 'invalid-track' };
  }
  if (p.examId === '') return { ok: false, reason: 'empty-examId' };
  if (p.examId != null && typeof p.examId !== 'string') {
    return { ok: false, reason: 'bad-examId' };
  }

  if (p.optionOrders !== undefined) {
    if (!Array.isArray(p.optionOrders)) return { ok: false, reason: 'optionOrders-type' };
    // Legacy: omit or empty; if present non-empty must align 1:1 with questionIds
    if (p.optionOrders.length > 0 && p.optionOrders.length !== questionIds.length) {
      return { ok: false, reason: 'optionOrders-length' };
    }
  }

  if (p.optionOrderVersion !== undefined && p.optionOrderVersion !== 1) {
    return { ok: false, reason: 'unsupported-option-order-version' };
  }

  return {
    ok: true,
    draft: {
      optionOrderVersion: p.optionOrderVersion as 1 | undefined,
      questionIds,
      optionOrders: p.optionOrders as number[][] | undefined,
      answers,
      reviewAttempts,
      reviewSessionId: p.reviewSessionId as string | undefined,
      elapsedSeconds: p.elapsedSeconds as number | undefined,
      currentIdx: p.currentIdx as number,
      mode: p.mode as PracticeMode,
      topicId: (p.topicId as string | undefined) ?? undefined,
      topicIds: p.topicIds as string[] | undefined,
      scope: p.scope as 'subject' | 'all' | undefined,
      subjectId: (p.subjectId as string | undefined) ?? undefined,
      count: p.count as number | 'all' | undefined,
      difficulty: p.difficulty as DifficultyFilter | undefined,
      timeLimit: p.timeLimit as TimeLimitSetting | undefined,
      wrongPool: p.wrongPool as boolean | undefined,
      track: (p.track as string | null | undefined) ?? null,
      examId: (p.examId as string | null | undefined) ?? null,
    },
  };
}

/**
 * Dashboard / preflight resume eligibility — stronger than shape alone.
 * Does not load the question bank; QuizScreen still runs reconcileRestoredDraft.
 *
 * - no-draft / invalid-shape → not offerable
 * - workspace null → unknown (do not claim resumable)
 * - track/exam mismatch → incompatible
 * - shape OK + workspace match → eligible to offer (bank checks still at resume)
 */
export type DraftResumeAssessment =
  | { status: 'eligible'; draft: SavedDraftShape }
  | { status: 'none' }
  | { status: 'invalid'; reason: string }
  | { status: 'incompatible'; reason: string }
  | { status: 'unknown'; reason: string };

export function assessSavedDraftForResume(
  raw: unknown,
  workspace: { trackId: string; examId: string | null } | null,
): DraftResumeAssessment {
  if (raw == null) return { status: 'none' };
  const shape = validateDraftShape(raw);
  if (!shape.ok) return { status: 'invalid', reason: shape.reason };

  const draft = shape.draft;

  // Active workspace is required to claim compatibility — do not treat null as a match
  if (!workspace || !workspace.trackId) {
    return { status: 'unknown', reason: 'no-active-workspace' };
  }

  const draftTrack = draft.track ?? null;
  const draftExam = draft.examId ?? null;
  // Legacy drafts without track: not safely offerable from Home
  if (draftTrack == null || draftTrack === '') {
    return { status: 'incompatible', reason: 'draft-missing-track' };
  }
  if (draftTrack !== workspace.trackId) {
    return { status: 'incompatible', reason: 'track-mismatch' };
  }
  if (draftExam !== workspace.examId) {
    return { status: 'incompatible', reason: 'exam-mismatch' };
  }

  return { status: 'eligible', draft };
}

/**
 * Same grading rules as QuizScreen — single source for resume recompute.
 * selectedIndices are in the *display* option space (after permutation applied).
 */
export function gradeAnswer(question: Question, selectedIndices: number[]): boolean {
  if (question.type === 'multi') {
    const correct = [...(question.correctAnswer as number[])].sort((a, b) => a - b);
    const selected = [...selectedIndices].sort((a, b) => a - b);
    return correct.length === selected.length && correct.every((v, i) => v === selected[i]);
  }
  if (question.type === 'fill_blank') {
    if (selectedIndices.length === 0) return false;
    return selectedIndices[0] === (question.correctAnswer as number);
  }
  if (question.type === 'matching') {
    const correct = question.correctAnswer as number[];
    if (selectedIndices.length !== correct.length) return false;
    for (let i = 0; i < correct.length; i++) {
      const v = selectedIndices[i];
      if (v === undefined || v === null || v < 0 || v !== correct[i]) return false;
    }
    return true;
  }
  return selectedIndices.length === 1 && selectedIndices[0] === question.correctAnswer;
}

/** Typed-answer normalization: case-insensitive, whitespace-collapsed, trailing punctuation trimmed. */
export function normalizeTypedAnswer(text: string): string {
  return text.trim().toLowerCase().replace(/\s+/g, ' ').replace(/[.!?]+$/, '');
}

/**
 * Map a typed answer to a display-space option index (the grading contract is one index).
 * Exact normalized match wins; otherwise the first non-correct option records a miss,
 * keeping the stored index valid for draft resume while grading stays index-based.
 */
export function typedAnswerIndex(question: Question, text: string): number | null {
  const options = question.options ?? [];
  if (options.length === 0) return null;
  const normalized = normalizeTypedAnswer(text);
  if (!normalized) return null;
  const exact = options.findIndex((option) => normalizeTypedAnswer(option) === normalized);
  if (exact >= 0) return exact;
  const correct = typeof question.correctAnswer === 'number' ? question.correctAnswer : -1;
  const miss = options.findIndex((_, i) => i !== correct);
  return miss >= 0 ? miss : 0;
}

/** Validate display-space selections against a restored question. */
export function selectionsValidForQuestion(
  question: Question,
  selectedIndices: number[],
): boolean {
  const n = question.options?.length ?? 0;
  if (!Array.isArray(selectedIndices)) return false;

  if (question.type === 'single' || question.type === 'true_false' || question.type === 'fill_blank') {
    if (selectedIndices.length !== 1) return false;
    const i = selectedIndices[0];
    return Number.isInteger(i) && i >= 0 && i < n;
  }

  if (question.type === 'multi') {
    if (selectedIndices.length === 0) return false;
    const seen = new Set<number>();
    for (const i of selectedIndices) {
      if (!Number.isInteger(i) || i < 0 || i >= n) return false;
      if (seen.has(i)) return false; // duplicates not meaningful
      seen.add(i);
    }
    return true;
  }

  if (question.type === 'matching') {
    const matchN = question.matchOptions?.length ?? 0;
    // Dense: one entry per stem option; value is index into matchOptions
    if (selectedIndices.length !== n) return false;
    for (const i of selectedIndices) {
      if (!Number.isInteger(i) || i < 0 || i >= matchN) return false;
    }
    return true;
  }

  // calculation / unknown: treat like single if options present
  if (n > 0) {
    if (selectedIndices.length !== 1) return false;
    const i = selectedIndices[0];
    return Number.isInteger(i) && i >= 0 && i < n;
  }
  return false;
}

export type RestoredDraftResult =
  | {
      ok: true;
      questions: Question[];
      optionOrders: number[][];
      answers: SavedAnswerRecord[];
      reviewAttempts?: SavedReviewAttemptRecord[];
    }
  | { ok: false; reason: string };

/**
 * After questions are loaded and scoped: validate permutations + selections,
 * recompute correctness (do not trust stored `correct`).
 * `bankQuestions` must be in saved questionIds order, bank (unshuffled) form.
 */
export function reconcileRestoredDraft(
  bankQuestions: Question[],
  draft: SavedDraftShape,
): RestoredDraftResult {
  if (bankQuestions.length !== draft.questionIds.length) {
    return { ok: false, reason: 'question-count-mismatch' };
  }
  for (let i = 0; i < bankQuestions.length; i++) {
    if (bankQuestions[i].id !== draft.questionIds[i]) {
      return { ok: false, reason: 'question-order-mismatch' };
    }
  }

  const hasOrders =
    Array.isArray(draft.optionOrders) && draft.optionOrders.length === draft.questionIds.length;

  // If any answer exists and orders are partially malformed → reject (no silent reinterpret)
  if (hasOrders) {
    for (let i = 0; i < bankQuestions.length; i++) {
      const q = bankQuestions[i];
      const order = draft.optionOrders![i];
      const n = q.options?.length ?? 0;
      if (order == null) {
        // treat missing slot as identity only if no answers for this q
        const hasAns = draft.answers.some((a) => a.questionId === q.id);
        if (hasAns) return { ok: false, reason: 'missing-option-order-for-answered' };
        continue;
      }
      if (!isValidOptionPermutation(order, n)) {
        return { ok: false, reason: 'invalid-option-order' };
      }
    }
  } else if (draft.optionOrders && draft.optionOrders.length > 0) {
    return { ok: false, reason: 'optionOrders-length' };
  }

  // Older clients saved a repeat's permutation relative to its first display.
  // Convert that permutation and its submissions back to bank indices once.
  if (draft.optionOrderVersion === undefined && hasOrders) {
    const firstPosition = new Map<string, number>();
    const orders = draft.optionOrders!.map((order, index) => {
      order ??= bankQuestions[index].options.map((_, position) => position);
      const id = draft.questionIds[index];
      const first = firstPosition.get(id);
      if (first === undefined) {
        firstPosition.set(id, index);
        return order;
      }
      const initialOrder = draft.optionOrders![first] ?? bankQuestions[first].options.map((_, position) => position);
      return order.map((position) => initialOrder[position]);
    });
    const migrateAttempt = (attempt: SavedReviewAttemptRecord): SavedReviewAttemptRecord => {
      const first = firstPosition.get(attempt.questionId);
      if (first === undefined || first === attempt.questionIndex ||
          !isValidOptionPermutation(attempt.optionOrder, bankQuestions[first].options.length)) return attempt;
      return { ...attempt, optionOrder: attempt.optionOrder.map((position) => orders[first][position]) };
    };
    const attempts = draft.reviewAttempts?.map(migrateAttempt);
    const answers = draft.answers.map((answer) => {
      const matchingAttempts = attempts?.filter((attempt) => attempt.questionId === answer.questionId) ?? [];
      const lastAttempt = matchingAttempts[matchingAttempts.length - 1];
      if (lastAttempt) return { ...answer, optionOrder: lastAttempt.optionOrder };
      // Pre-attempt-log drafts use the current item's position and its recorded order.
      const first = firstPosition.get(answer.questionId)!;
      const last = draft.questionIds.lastIndexOf(answer.questionId);
      const repeated = last !== first && last <= draft.currentIdx &&
        JSON.stringify(answer.optionOrder) !== JSON.stringify(draft.optionOrders![first]);
      return { ...answer, optionOrder: repeated ? orders[last] : answer.optionOrder ?? orders[first] };
    });
    draft = { ...draft, optionOrderVersion: 1, optionOrders: orders, answers, reviewAttempts: attempts };
  }

  const restored: Question[] = [];
  const optionOrders: number[][] = [];

  for (let i = 0; i < bankQuestions.length; i++) {
    const q = bankQuestions[i];
    const n = q.options?.length ?? 0;
    let order = (q.options ?? []).map((_, j) => j);
    if (hasOrders && draft.optionOrders![i] && isValidOptionPermutation(draft.optionOrders![i], n)) {
      order = draft.optionOrders![i];
    }
    optionOrders.push(order);
    restored.push(applyOptionOrderPure(q, order));
  }

  const byId = new Map(bankQuestions.map((q) => [q.id, q]));
  const lastPositionById = new Map<string, number>();
  draft.questionIds.forEach((id, index) => lastPositionById.set(id, index));
  const answers: SavedAnswerRecord[] = [];
  for (const a of draft.answers) {
    const base = byId.get(a.questionId);
    if (!base) return { ok: false, reason: 'answer-unknown-question' };
    const fallbackOrder = optionOrders[lastPositionById.get(a.questionId) ?? 0] ?? (base.options ?? []).map((_, i) => i);
    const order = a.optionOrder ?? fallbackOrder;
    if (!isValidOptionPermutation(order, base.options?.length ?? 0)) return { ok: false, reason: 'invalid-answer-option-order' };
    const displayed = applyOptionOrderPure(base, order);
    if (!selectionsValidForQuestion(displayed, a.selectedIndices)) {
      return { ok: false, reason: 'invalid-selection-for-type' };
    }
    const correct = gradeAnswer(displayed, a.selectedIndices);
    answers.push({ ...a, correct, optionOrder: [...order] });
  }

  let reviewAttempts: SavedReviewAttemptRecord[] | undefined;
  try {
    reviewAttempts = draft.reviewAttempts?.map((attempt) => {
    const base = byId.get(attempt.questionId);
    if (!base || !isValidOptionPermutation(attempt.optionOrder, base.options?.length ?? 0)) {
      throw new Error('invalid-review-attempt-option-order');
    }
    const displayed = applyOptionOrderPure(base, attempt.optionOrder);
    if (!selectionsValidForQuestion(displayed, attempt.selectedIndices)) {
      throw new Error('invalid-review-attempt-selection');
    }
      if (!Number.isInteger(attempt.questionIndex) || attempt.questionIndex < 0 || attempt.questionIndex >= draft.questionIds.length || draft.questionIds[attempt.questionIndex] !== attempt.questionId) {
        throw new Error('invalid-review-attempt-question-index');
      }
      return { ...attempt, correct: gradeAnswer(displayed, attempt.selectedIndices), optionOrder: [...attempt.optionOrder] };
    });
  } catch {
    return { ok: false, reason: 'invalid-review-attempts' };
  }
  return { ok: true, questions: restored, optionOrders, answers, reviewAttempts };
}

export function questionsMatchRequest(
  questions: Question[],
  request: QuizRequest,
  questionResults?: Record<string, { correct: boolean; timestamp: number }>,
): boolean {
  if (request.scope === 'subject' && request.subjectId) {
    for (const q of questions) {
      if (sectionMap[q.sectionId]?.subjectId !== request.subjectId) return false;
    }
  }
  if (request.mode === 'topic' && request.topicId) {
    for (const q of questions) {
      if (q.topicId !== request.topicId) return false;
    }
  }
  if (request.topicIds && request.topicIds.length > 0) {
    const set = new Set(request.topicIds);
    for (const q of questions) {
      if (!set.has(q.topicId)) return false;
    }
  }
  if (request.difficulty && request.difficulty !== 'any') {
    for (const q of questions) {
      if (q.difficulty !== request.difficulty) return false;
    }
  }
  if (request.wrongPool && questionResults) {
    for (const q of questions) {
      const r = questionResults[q.id];
      if (!r || r.correct) return false;
    }
  }
  return true;
}

export function topicBelongsToSubject(topicId: string, subjectId: string): boolean {
  const topic = getTopic(topicId);
  if (!topic) return false;
  return sectionMap[topic.sectionId]?.subjectId === subjectId;
}

export function questionInSessionScope(
  q: Question,
  snap: QuizSessionSnapshot,
): boolean {
  const sid = sectionMap[q.sectionId]?.subjectId;
  if (!sid || !snap.allowedSubjectIds.includes(sid)) return false;
  return contentEligibleForScope(q, snap.scopeInput);
}
