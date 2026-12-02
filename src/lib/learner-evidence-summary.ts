/**
 * Separate quiz and practical evidence summaries for the learner model.
 *
 * Quiz readiness and practical competence remain distinct. This module never
 * averages them into a single score and never converts practical evidence
 * into a mastery claim.
 */

import type { AppData } from '../types.ts';
import type { ActivityEvidenceEvent } from './activity-evidence.ts';
import { computeReadiness, type ReadinessResult } from './readiness.ts';
import {
  computePracticalDelayedRetention,
  computePracticalTransferStats,
  type PracticalRetentionStats,
  type PracticalTransferStats,
  type TransferActivityPair,
} from './practical-retention-and-transfer.ts';
import {
  buildPracticalCompetenceSignal,
  type PracticalCompetenceSignal,
} from './practical-competence-signal.ts';
import { replayActivityAttempt } from './activity-evidence.ts';

export interface LearnerEvidenceSummary {
  quizReadiness: ReadinessResult | null;
  practicalSignals: PracticalCompetenceSignal[];
  practicalDelayedRetention: PracticalRetentionStats | null;
  practicalTransfer: PracticalTransferStats | null;
  /** Explicit statement that the two evidence streams are not combined. */
  separationNote: string;
}

export function summarizeLearnerEvidence(
  data: AppData | null,
  totalTopics: number,
  scopedTopicIds: Set<string>,
  practicalEvents: ActivityEvidenceEvent[],
  transferPairs: TransferActivityPair[] = [],
): LearnerEvidenceSummary {
  const quizReadiness = data
    ? computeReadiness(data, totalTopics, scopedTopicIds)
    : null;

  const byAttempt = new Map<string, ActivityEvidenceEvent[]>();
  for (const event of practicalEvents) {
    const list = byAttempt.get(event.attemptId) ?? [];
    list.push(event);
    byAttempt.set(event.attemptId, list);
  }

  const practicalSignals: PracticalCompetenceSignal[] = [];
  for (const [attemptId, events] of byAttempt) {
    try {
      practicalSignals.push(buildPracticalCompetenceSignal(replayActivityAttempt(events, attemptId)));
    } catch {
      // Skip invalid attempts.
    }
  }
  // Order by submission time (latest attempt last) so "latest signal" in
  // downstream consumers means latest-submitted, not latest-started.
  const lastEventAt = new Map<string, number>();
  for (const [attemptId, events] of byAttempt) {
    lastEventAt.set(attemptId, Math.max(...events.map((e) => e.occurredAt)));
  }
  practicalSignals.sort(
    (a, b) => (lastEventAt.get(a.attemptId) ?? 0) - (lastEventAt.get(b.attemptId) ?? 0),
  );

  const practicalDelayedRetention = practicalEvents.length
    ? computePracticalDelayedRetention(practicalEvents)
    : null;

  const practicalTransfer = transferPairs.length
    ? computePracticalTransferStats(practicalEvents, transferPairs)
    : null;

  return {
    quizReadiness,
    practicalSignals,
    practicalDelayedRetention,
    practicalTransfer,
    separationNote:
      'Quiz readiness and practical evidence are reported separately. Practical signals are descriptive and are not mastery scores.',
  };
}
