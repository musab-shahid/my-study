/**
 * Immutable per-attempt review events (learning-science Phase 0).
 * Aggregates remain authoritative until a future cutover; events dual-write alongside them.
 */

export type ReviewConfidence = 1 | 2 | 3; // 1=guess, 2=think so, 3=sure

export type ReviewMode =
  | 'topic'
  | 'quick'
  | 'mock'
  | 'review'
  | 'challenge'
  | 'diagnostic'
  | 'flashcard'
  | 'lesson-check';

export type ReviewGrade = 'again' | 'hard' | 'good' | 'easy';

const VALID_MODES: readonly string[] = [
  'topic',
  'quick',
  'mock',
  'review',
  'challenge',
  'diagnostic',
  'flashcard',
  'lesson-check',
];

export interface ReviewEvent {
  /** Unique across devices (UUIDv4 for broad browser support). */
  id: string;
  /** Epoch ms when the learner submitted the answer. */
  ts: number;
  deviceId: string;
  sessionId: string;
  /** Stable question or card id. */
  itemId: string;
  /** Skill unit: variantGroupId when known, else topicId, else itemId. */
  skillId: string;
  mode: ReviewMode;
  /** Binary correctness projection. For flashcards, the explicit grade is authoritative. */
  correct: boolean;
  /** Whether this was a learner submission or an unanswered timeout slot. */
  responseStatus?: 'submitted' | 'unanswered';
  /** Only the final outcome per question mirrors AppData aggregates. */
  aggregateEligible?: boolean;
  /** Time from item shown to answer, if measured. */
  latencyMs?: number;
  /** Optional metacognitive rating before feedback. */
  confidence?: ReviewConfidence;
  /** Explicit learner-selected flashcard grade; never inferred from correctness/confidence. */
  grade?: ReviewGrade;
  /** Selected option id/key for distractor analytics. */
  chosenOption?: string;
  /** Scheduler / dual-write schema tag. */
  algoVersion: string;
}

export const REVIEW_EVENT_ALGO_VERSION = 'dual-write-v2';

export function createReviewEventId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `re_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
}

/** Error category for event validation. */
export type EventValidationError =
  | 'missing_id'
  | 'missing_itemId'
  | 'missing_skillId'
  | 'invalid_ts'
  | 'invalid_mode'
  | 'invalid_correct'
  | 'invalid_algoVersion'
  | 'invalid_confidence'
  | 'invalid_grade'
  | 'invalid_responseStatus'
  | 'invalid_aggregateEligible'
  | 'invalid_latencyMs';

export function validateReviewEvent(e: unknown): { valid: true } | { valid: false; errors: EventValidationError[] } {
  if (e == null || typeof e !== 'object') return { valid: false, errors: ['missing_id' as EventValidationError] };
  const o = e as Record<string, unknown>;
  const errors: EventValidationError[] = [];

  if (typeof o.id !== 'string' || o.id.length === 0) errors.push('missing_id');
  if (typeof o.itemId !== 'string' || o.itemId.length === 0) errors.push('missing_itemId');
  if (typeof o.skillId !== 'string' || o.skillId.length === 0) errors.push('missing_skillId');
  if (typeof o.ts !== 'number' || !Number.isFinite(o.ts)) errors.push('invalid_ts');
  if (typeof o.mode !== 'string' || !VALID_MODES.includes(o.mode)) errors.push('invalid_mode');
  if (typeof o.correct !== 'boolean') errors.push('invalid_correct');
  if (typeof o.algoVersion !== 'string' || o.algoVersion.length === 0) errors.push('invalid_algoVersion');
  if (o.confidence != null && ![1, 2, 3].includes(o.confidence as number)) errors.push('invalid_confidence');
  if (o.grade != null && (!['again', 'hard', 'good', 'easy'].includes(o.grade as string) || o.mode !== 'flashcard')) errors.push('invalid_grade');
  if (o.responseStatus != null && !['submitted', 'unanswered'].includes(o.responseStatus as string)) errors.push('invalid_responseStatus');
  if (o.responseStatus === 'unanswered' && (
    !['topic', 'quick', 'mock', 'review', 'challenge', 'diagnostic'].includes(String(o.mode)) ||
    o.confidence != null || o.latencyMs != null || o.chosenOption != null
  )) errors.push('invalid_responseStatus');
  if (o.aggregateEligible != null && typeof o.aggregateEligible !== 'boolean') errors.push('invalid_aggregateEligible');
  if (o.aggregateEligible === true && !['topic', 'quick', 'mock', 'review', 'challenge', 'diagnostic'].includes(String(o.mode))) errors.push('invalid_aggregateEligible');
  if (o.latencyMs != null && (typeof o.latencyMs !== 'number' || !Number.isFinite(o.latencyMs))) errors.push('invalid_latencyMs');

  return errors.length === 0 ? { valid: true } : { valid: false, errors };
}

/**
 * Map correctness + optional confidence to a graded label (FSRS-style).
 * Confident wrong → again (hypercorrection target).
 * Unsure correct → hard (weak encoding signal).
 */
export function gradeFromAttempt(
  correct: boolean,
  confidence?: ReviewConfidence,
): ReviewGrade {
  if (!correct) {
    return confidence === 3 ? 'again' : confidence === 1 ? 'hard' : 'again';
  }
  if (confidence === 1) return 'hard';
  if (confidence === 3) return 'easy';
  return 'good';
}

export interface AttemptInput {
  itemId: string;
  skillId: string;
  correct: boolean;
  mode: ReviewMode;
  latencyMs?: number;
  confidence?: ReviewConfidence;
  grade?: ReviewGrade;
  responseStatus?: 'submitted' | 'unanswered';
  aggregateEligible?: boolean;
  chosenOption?: string;
  ts?: number;
  deviceId?: string;
  sessionId?: string;
  algoVersion?: string;
}

export function deterministicReviewEventId(sessionId: string, itemId: string, index: number): string {
  return `${sessionId}:${itemId}:${index}`;
}

export function buildReviewEvent(input: AttemptInput, index?: number): ReviewEvent {
  const id = (input.sessionId && typeof index === 'number')
    ? deterministicReviewEventId(input.sessionId, input.itemId, index)
    : createReviewEventId();
  return {
    id,
    ts: input.ts ?? Date.now(),
    deviceId: input.deviceId ?? 'unknown-device',
    sessionId: input.sessionId ?? `session_${input.ts ?? Date.now()}`,
    itemId: input.itemId,
    skillId: input.skillId,
    mode: input.mode,
    correct: input.correct,
    latencyMs: input.latencyMs,
    confidence: input.confidence,
    grade: input.grade,
    responseStatus: input.responseStatus ?? 'submitted',
    aggregateEligible: input.aggregateEligible ?? ['topic', 'quick', 'mock', 'review', 'challenge', 'diagnostic'].includes(input.mode),
    chosenOption: input.chosenOption,
    algoVersion: input.algoVersion ?? REVIEW_EVENT_ALGO_VERSION,
  };
}
