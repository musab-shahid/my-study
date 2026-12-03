/**
 * Practical delayed retention and transfer signals.
 *
 * These helpers work exclusively from append-only activity evidence and the
 * descriptive practical-competence signal. They never invent quiz-style
 * correctness, never update mastery, and never claim that a delayed or
 * transfer observation proves durable unassisted competence.
 *
 * Delayed practical retention counts only independent-leaning submissions
 * that occur at least `minDelayDays` after the first event of the same
 * activityId. Transfer counts independent-leaning submissions on a
 * designated transfer activity that occur after a prior independent-leaning
 * submission on a source activity.
 */

import type { ActivityEvidenceEvent } from './activity-evidence.ts';
import {
  buildPracticalCompetenceSignal,
  type PracticalCompetenceSignal,
} from './practical-competence-signal.ts';
import { replayActivityAttempt } from './activity-evidence.ts';

const DAY_MS = 86_400_000;

export interface PracticalRetentionStats {
  /** Number of independent-leaning submissions that met the delay threshold. */
  n: number;
  /** Distinct activityIds that contributed at least one delayed observation. */
  uniqueActivities: number;
  minDelayDays: number;
  /** Human-readable note that this is not a mastery or causal claim. */
  note: string;
}

export interface TransferObservation {
  sourceActivityId: string;
  transferActivityId: string;
  sourceAttemptId: string;
  transferAttemptId: string;
  sourceOccurredAt: number;
  transferOccurredAt: number;
  delayDays: number;
  transferIndependentLeaning: boolean;
}

export interface PracticalTransferStats {
  /** One transfer attempt matched to one unique configured source/transfer pair. */
  observations: number;
  /** Attempt-level details, including the selected latest qualifying source attempt. */
  observationDetails: TransferObservation[];
  independentLeaningOnTransfer: number;
  uniqueSourceActivities: number;
  uniqueTransferActivities: number;
  note: string;
}

function attemptsById(events: ActivityEvidenceEvent[]): Map<string, ActivityEvidenceEvent[]> {
  const groups = new Map<string, ActivityEvidenceEvent[]>();
  for (const event of events) {
    const list = groups.get(event.attemptId) ?? [];
    list.push(event);
    groups.set(event.attemptId, list);
  }
  return groups;
}

function signalsFromEvents(events: ActivityEvidenceEvent[]): PracticalCompetenceSignal[] {
  const byAttempt = attemptsById(events);
  const signals: PracticalCompetenceSignal[] = [];
  for (const [attemptId, attemptEvents] of byAttempt) {
    try {
      const replay = replayActivityAttempt(attemptEvents, attemptId);
      signals.push(buildPracticalCompetenceSignal(replay));
    } catch {
      // Skip attempts that fail replay validation; do not invent a signal.
    }
  }
  return signals;
}

export function computePracticalDelayedRetention(
  events: ActivityEvidenceEvent[],
  minDelayDays = 7,
): PracticalRetentionStats {
  if (!Number.isFinite(minDelayDays) || minDelayDays < 0) {
    throw new RangeError('minDelayDays must be a finite non-negative number.');
  }
  const minDelayMs = minDelayDays * DAY_MS;
  const signals = signalsFromEvents(events);
  const eligibleActivities = new Set<string>();
  let n = 0;

  for (const signal of signals) {
    if (!signal.independentLeaning) continue;
    // Baseline is the first event on this activity from an EARLIER attempt.
    // Including the evaluated attempt's own start would let one long-resumed
    // attempt count as delayed retention of itself.
    let firstSeen: number | null = null;
    for (const event of events) {
      if (event.activityId !== signal.activityId || event.attemptId === signal.attemptId) continue;
      if (firstSeen == null || event.occurredAt < firstSeen) firstSeen = event.occurredAt;
    }
    if (firstSeen == null) continue;
    // Use the submission time approximated by the latest event in the attempt.
    const attemptEvents = events.filter((e) => e.attemptId === signal.attemptId);
    const submittedAt = Math.max(...attemptEvents.map((e) => e.occurredAt));
    if (submittedAt - firstSeen < minDelayMs) continue;
    n += 1;
    eligibleActivities.add(signal.activityId);
  }

  return {
    n,
    uniqueActivities: eligibleActivities.size,
    minDelayDays,
    note: 'Counts only independent-leaning practical submissions after a delay. Not a mastery, proficiency, or causal claim.',
  };
}

export interface TransferActivityPair {
  sourceActivityId: string;
  transferActivityId: string;
}

export function computePracticalTransferStats(
  events: ActivityEvidenceEvent[],
  pairs: TransferActivityPair[],
  minDelayDays = 1,
): PracticalTransferStats {
  if (!Number.isFinite(minDelayDays) || minDelayDays < 0) {
    throw new RangeError('minDelayDays must be a finite non-negative number.');
  }

  const signals = signalsFromEvents(events);
  const independentByActivity = new Map<string, PracticalCompetenceSignal[]>();
  for (const signal of signals) {
    if (!signal.independentLeaning) continue;
    const list = independentByActivity.get(signal.activityId) ?? [];
    list.push(signal);
    independentByActivity.set(signal.activityId, list);
  }

  // A submitted attempt is the observation timestamp. Do not use its first
  // event or a later unrelated event: the comparison is between submissions.
  const submittedAtByAttempt = new Map<string, number>();
  for (const event of events) {
    if (event.kind === 'activity_submitted' && Number.isFinite(event.occurredAt)) {
      submittedAtByAttempt.set(event.attemptId, event.occurredAt);
    }
  }

  // A repeated configuration row must not multiply the same transfer attempt.
  // The unit is one transfer attempt × one unique configured activity pair.
  const uniquePairs = new Map<string, TransferActivityPair>();
  for (const pair of pairs) {
    const key = JSON.stringify([pair.sourceActivityId, pair.transferActivityId]);
    if (!uniquePairs.has(key)) uniquePairs.set(key, pair);
  }

  const observations: TransferObservation[] = [];
  const minDelayMs = minDelayDays * DAY_MS;
  const compareAttemptIds = (left: string, right: string) => (
    left < right ? -1 : left > right ? 1 : 0
  );

  for (const pair of uniquePairs.values()) {
    const sources = (independentByActivity.get(pair.sourceActivityId) ?? [])
      .filter((source) => submittedAtByAttempt.has(source.attemptId));
    const transfers = (independentByActivity.get(pair.transferActivityId) ?? [])
      .filter((transfer) => submittedAtByAttempt.has(transfer.attemptId))
      .sort((left, right) => (
        submittedAtByAttempt.get(left.attemptId)! - submittedAtByAttempt.get(right.attemptId)!
        || compareAttemptIds(left.attemptId, right.attemptId)
      ));

    for (const transfer of transfers) {
      const transferAt = submittedAtByAttempt.get(transfer.attemptId)!;
      const latestQualifyingSource = sources
        .filter((source) => {
          if (source.attemptId === transfer.attemptId) return false;
          const sourceAt = submittedAtByAttempt.get(source.attemptId)!;
          const delay = transferAt - sourceAt;
          return delay > 0 && delay >= minDelayMs;
        })
        .sort((left, right) => (
          submittedAtByAttempt.get(right.attemptId)! - submittedAtByAttempt.get(left.attemptId)!
          || compareAttemptIds(left.attemptId, right.attemptId)
        ))[0];

      if (!latestQualifyingSource) continue;
      const sourceAt = submittedAtByAttempt.get(latestQualifyingSource.attemptId)!;
      observations.push({
        sourceActivityId: pair.sourceActivityId,
        transferActivityId: pair.transferActivityId,
        sourceAttemptId: latestQualifyingSource.attemptId,
        transferAttemptId: transfer.attemptId,
        sourceOccurredAt: sourceAt,
        transferOccurredAt: transferAt,
        delayDays: (transferAt - sourceAt) / DAY_MS,
        transferIndependentLeaning: true,
      });
    }
  }

  const sourceActivities = new Set(observations.map((observation) => observation.sourceActivityId));
  const transferActivities = new Set(observations.map((observation) => observation.transferActivityId));
  const independentTransferAttempts = new Set(observations.map((observation) => observation.transferAttemptId));

  return {
    observations: observations.length,
    observationDetails: observations,
    independentLeaningOnTransfer: independentTransferAttempts.size,
    uniqueSourceActivities: sourceActivities.size,
    uniqueTransferActivities: transferActivities.size,
    note: 'Not a mastery or causal claim. Counts one transfer attempt per unique configured activity pair, matched to the latest qualifying earlier independent-leaning source attempt. The unit is an attempt-pair observation, not an independent learner.',
  };
}

/**
 * Minimal transfer-activity contract that reuses the existing evidence
 * envelope. A transfer activity is just another activityId that shares the
 * same objective family but presents an unfamiliar problem. No scoring is
 * defined here.
 */
export interface TransferActivityDefinition {
  activityId: string;
  sourceActivityId: string;
  objectiveIds: string[];
  title: string;
  description: string;
  /** Starter code or prompt that differs from the source activity. */
  starterPrompt: string;
}

export const NUMPY_TRANSFER_ACTIVITY: TransferActivityDefinition = {
  activityId: 'cgei-ds-a-52-numpy-transfer',
  sourceActivityId: 'cgei-ds-a-52-numpy',
  objectiveIds: ['cgei-ds-o-52-arrays'],
  title: 'NumPy transfer: new rainfall stations',
  description:
    'Apply the same array, missing-value, and aggregation skills to a different set of stations and a different time window. This is an unfamiliar problem; success here is descriptive evidence of transfer, not a mastery claim.',
  starterPrompt: `import numpy as np

# New stations, different missing-value pattern.
# Stations: A, B, C
# Days: 1-4
rainfall = np.array([
    [5.0, np.nan, 12.0, 8.0],
    [np.nan, 3.0, -9999, 7.0],
    [9.0, 4.0, 6.0, np.nan],
])
# TODO: build a valid mask (neither NaN nor -9999), compute per-station
# valid counts and means, and explain one limitation of this short record.
`,
};
