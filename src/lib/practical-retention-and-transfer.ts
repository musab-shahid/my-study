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
  observations: number;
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

  const observations: TransferObservation[] = [];
  const sourceActivities = new Set<string>();
  const transferActivities = new Set<string>();
  const minDelayMs = minDelayDays * DAY_MS;

  for (const pair of pairs) {
    const sources = independentByActivity.get(pair.sourceActivityId) ?? [];
    const transfers = independentByActivity.get(pair.transferActivityId) ?? [];
    for (const source of sources) {
      const sourceEvents = events.filter((e) => e.attemptId === source.attemptId);
      const sourceAt = Math.max(...sourceEvents.map((e) => e.occurredAt));
      for (const transfer of transfers) {
        const transferEvents = events.filter((e) => e.attemptId === transfer.attemptId);
        const transferAt = Math.max(...transferEvents.map((e) => e.occurredAt));
        if (transferAt - sourceAt < minDelayMs) continue;
        observations.push({
          sourceActivityId: pair.sourceActivityId,
          transferActivityId: pair.transferActivityId,
          sourceAttemptId: source.attemptId,
          transferAttemptId: transfer.attemptId,
          sourceOccurredAt: sourceAt,
          transferOccurredAt: transferAt,
          delayDays: (transferAt - sourceAt) / DAY_MS,
          transferIndependentLeaning: true,
        });
        sourceActivities.add(pair.sourceActivityId);
        transferActivities.add(pair.transferActivityId);
      }
    }
  }

  return {
    observations: observations.length,
    independentLeaningOnTransfer: observations.length,
    uniqueSourceActivities: sourceActivities.size,
    uniqueTransferActivities: transferActivities.size,
    note: 'Counts independent-leaning submissions on a transfer activity that follow an independent-leaning submission on a source activity. Not a mastery or causal claim.',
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
