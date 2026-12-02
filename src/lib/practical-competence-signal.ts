/**
 * Descriptive practical-competence signal derived from activity evidence.
 *
 * This is intentionally not a mastery score, not a readiness number, and not
 * a calibrated estimate of unassisted ability. It only summarises what the
 * append-only evidence already records for a single practical attempt so that
 * future learner-model work can distinguish supported practice from
 * independent-leaning submissions without inventing quiz-style correctness.
 *
 * Rules:
 * - Never invent missing events.
 * - Never convert a successful code run into "the learner can do it".
 * - Low assistance + a submission is labelled "independent-leaning", not
 *   "mastered" or "proficient".
 * - The signal is per-attempt and does not aggregate across activities.
 */

import type { ActivityAttemptReplay, ActivityExecutionOutcome } from './activity-evidence.ts';

export type PracticalAssistanceLevel = 'none' | 'minimal' | 'moderate' | 'heavy';

export interface PracticalCompetenceSignal {
  attemptId: string;
  activityId: string;
  objectiveIds: string[];
  submitted: boolean;
  /** True only when a submission exists and at least one code run succeeded. */
  submittedWithSuccessfulRun: boolean;
  successfulRunCount: number;
  errorRunCount: number;
  hintsRevealed: number;
  totalCodeRuns: number;
  responseCount: number;
  predictionCount: number;
  assistanceLevel: PracticalAssistanceLevel;
  /**
   * Independent-leaning when a submission exists, at least one successful run
   * is present, and assistance is none or minimal. Still not a mastery claim.
   */
  independentLeaning: boolean;
  /** Short human-readable description that avoids overclaiming. */
  summary: string;
}

function countOutcomes(
  runs: ActivityAttemptReplay['codeRuns'],
): { success: number; error: number } {
  let success = 0;
  let error = 0;
  for (const run of runs) {
    if (run.outcome === 'success') success += 1;
    else if (run.outcome === 'error' || run.outcome === 'timeout' || run.outcome === 'stopped') error += 1;
  }
  return { success, error };
}

export function assistanceLevelFromCounts(
  hintsRevealed: number,
  totalCodeRuns: number,
): PracticalAssistanceLevel {
  if (hintsRevealed === 0 && totalCodeRuns <= 2) return 'none';
  if (hintsRevealed <= 1 && totalCodeRuns <= 4) return 'minimal';
  if (hintsRevealed <= 2 && totalCodeRuns <= 8) return 'moderate';
  return 'heavy';
}

export function buildPracticalCompetenceSignal(
  replay: ActivityAttemptReplay,
): PracticalCompetenceSignal {
  const { success, error } = countOutcomes(replay.codeRuns);
  const hintsRevealed = replay.hintIds.length;
  const totalCodeRuns = replay.codeRuns.length;
  const submitted = replay.submission !== null;
  const submittedWithSuccessfulRun = submitted && success > 0;
  const assistanceLevel = assistanceLevelFromCounts(hintsRevealed, totalCodeRuns);
  const independentLeaning =
    submittedWithSuccessfulRun && (assistanceLevel === 'none' || assistanceLevel === 'minimal');

  const parts: string[] = [];
  if (!submitted) {
    parts.push('Activity not submitted.');
  } else {
    parts.push('Submission recorded.');
  }
  if (success > 0) parts.push(`${success} successful run${success === 1 ? '' : 's'}.`);
  if (error > 0) parts.push(`${error} non-success run${error === 1 ? '' : 's'}.`);
  if (hintsRevealed > 0) parts.push(`${hintsRevealed} hint${hintsRevealed === 1 ? '' : 's'} revealed.`);
  if (replay.responses.length > 0) parts.push(`${replay.responses.length} written response${replay.responses.length === 1 ? '' : 's'}.`);
  if (independentLeaning) {
    parts.push('Independent-leaning (low assistance + successful submission).');
  } else if (submitted) {
    parts.push('Assisted or incomplete relative to independent-leaning criteria.');
  }
  parts.push('Not a mastery or proficiency claim.');

  return {
    attemptId: replay.attemptId,
    activityId: replay.activityId,
    objectiveIds: [...replay.objectiveIds],
    submitted,
    submittedWithSuccessfulRun,
    successfulRunCount: success,
    errorRunCount: error,
    hintsRevealed,
    totalCodeRuns,
    responseCount: replay.responses.length,
    predictionCount: replay.predictions.length,
    assistanceLevel,
    independentLeaning,
    summary: parts.join(' '),
  };
}
