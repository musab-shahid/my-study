/**
 * Descriptive adaptive recommendations from practical evidence.
 *
 * These are suggestions only. They never change due dates, mastery, or
 * readiness scores. They simply describe what the recorded assistance and
 * submission pattern suggests a learner might do next.
 */

import type { PracticalCompetenceSignal } from './practical-competence-signal.ts';
import type { PracticalRetentionStats, PracticalTransferStats } from './practical-retention-and-transfer.ts';

export type RecommendationKind =
  | 'continue-supported-practice'
  | 'try-independent-attempt'
  | 'schedule-delayed-retrieval'
  | 'try-transfer'
  | 'review-explanations';

export interface AdaptiveRecommendation {
  kind: RecommendationKind;
  title: string;
  detail: string;
  /** True when the recommendation is based on practical evidence rather than quiz readiness. */
  fromPracticalEvidence: boolean;
}

export function recommendFromPracticalSignals(
  signals: PracticalCompetenceSignal[],
  delayed: PracticalRetentionStats | null = null,
  transfer: PracticalTransferStats | null = null,
): AdaptiveRecommendation[] {
  const recs: AdaptiveRecommendation[] = [];
  const latest = signals[signals.length - 1];

  if (!latest) {
    recs.push({
      kind: 'continue-supported-practice',
      title: 'Start a practical attempt',
      detail: 'No practical evidence is recorded yet. Begin the activity and submit so the system can see assistance and outcome.',
      fromPracticalEvidence: true,
    });
    return recs;
  }

  if (latest.assistanceLevel === 'heavy' || latest.assistanceLevel === 'moderate') {
    recs.push({
      kind: 'continue-supported-practice',
      title: 'More supported practice',
      detail: 'Recent assistance was moderate or heavy. Try another supported attempt before treating the skill as independent.',
      fromPracticalEvidence: true,
    });
  } else if (latest.independentLeaning) {
    recs.push({
      kind: 'try-transfer',
      title: 'Try an unfamiliar transfer problem',
      detail: 'An independent-leaning submission exists. A different dataset with the same skills is the next descriptive check for transfer.',
      fromPracticalEvidence: true,
    });
  }

  if (delayed && delayed.n === 0 && signals.some((s) => s.independentLeaning)) {
    recs.push({
      kind: 'schedule-delayed-retrieval',
      title: 'Revisit after a delay',
      detail: 'Independent-leaning work exists, but no delayed independent submission has been recorded yet. Bring the skill back after several days.',
      fromPracticalEvidence: true,
    });
  }

  if (transfer && transfer.observations === 0 && signals.some((s) => s.independentLeaning) && !recs.some((r) => r.kind === 'try-transfer')) {
    recs.push({
      kind: 'try-transfer',
      title: 'Transfer not yet observed',
      detail: 'No independent-leaning transfer submission has followed a source submission. An unfamiliar problem is still needed.',
      fromPracticalEvidence: true,
    });
  }

  if (latest.submitted && !latest.submittedWithSuccessfulRun) {
    recs.push({
      kind: 'try-independent-attempt',
      title: 'Finish an independent submission',
      detail: 'A submission was recorded without a successful run behind it. Re-run the working solution and submit again so the evidence shows a complete independent attempt.',
      fromPracticalEvidence: true,
    });
  }

  if (latest.responseCount === 0 && latest.submitted) {
    recs.push({
      kind: 'review-explanations',
      title: 'Add a written explanation',
      detail: 'A submission exists without a written response. Explaining the reasoning is part of the evidence, not an optional extra.',
      fromPracticalEvidence: true,
    });
  }

  if (recs.length === 0) {
    recs.push({
      kind: 'continue-supported-practice',
      title: 'Keep practising',
      detail: 'Evidence is present. Continue with a mix of supported practice and independent attempts; these suggestions are descriptive only.',
      fromPracticalEvidence: true,
    });
  }

  return recs;
}
