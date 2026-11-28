/**
 * Diagnostic placement scoring (Phase 3).
 *
 * A diagnostic quiz spreads ~15 questions across topics. Per-topic accuracy is
 * mapped to a readiness verdict per topic and the weakest topic drives the
 * recommendation. Diagnostic events are aggregate-eligible (review-event.ts),
 * so per-topic mastery evidence accumulates in topicProgress as well.
 */
import type { PracticeMode, Topic, TopicProgress } from '@/types';

export const DIAGNOSTIC_MODE: PracticeMode = 'diagnostic';

/** Weakest-topic decisions need at least this many answers in a topic. */
export const DIAGNOSTIC_MIN_TOPIC_ANSWERS = 3;

export type PlacementVerdict = 'strong' | 'developing' | 'weak';

export interface PlacementTopicResult {
  topicId: string;
  correct: number;
  total: number;
  verdict: PlacementVerdict;
}

export interface PlacementSummary {
  topics: PlacementTopicResult[];
  /** Topic with the weakest evidence, or null when no topic had enough answers. */
  weakestTopicId: string | null;
  overallAccuracy: number;
}

const VERDICT_RANK: Record<PlacementVerdict, number> = { strong: 0, developing: 1, weak: 2 };

export function verdictForAccuracy(accuracy: number): PlacementVerdict {
  if (accuracy >= 0.8) return 'strong';
  if (accuracy >= 0.5) return 'developing';
  return 'weak';
}

/**
 * Build a per-topic placement summary from per-topic quiz results.
 * Topics without the minimum answer count still report their tally but never
 * win the weakest-topic slot (too little evidence to act on).
 */
export function buildPlacementSummary(
  perTopic: Record<string, { correct: number; total: number }>,
): PlacementSummary {
  const topics: PlacementTopicResult[] = Object.entries(perTopic).map(([topicId, s]) => ({
    topicId,
    correct: s.correct,
    total: s.total,
    verdict: verdictForAccuracy(s.total > 0 ? s.correct / s.total : 0),
  }));

  let weakestTopicId: string | null = null;
  let weakestRank = -1;
  let weakestAccuracy = 0;
  for (const t of topics) {
    if (t.total < DIAGNOSTIC_MIN_TOPIC_ANSWERS) continue;
    const accuracy = t.correct / t.total;
    const rank = VERDICT_RANK[t.verdict];
    if (
      weakestTopicId === null ||
      rank > weakestRank ||
      (rank === weakestRank && accuracy < weakestAccuracy)
    ) {
      weakestTopicId = t.topicId;
      weakestRank = rank;
      weakestAccuracy = accuracy;
    }
  }

  const totalCorrect = topics.reduce((sum, t) => sum + t.correct, 0);
  const totalAnswered = topics.reduce((sum, t) => sum + t.total, 0);
  return {
    topics,
    weakestTopicId,
    overallAccuracy: totalAnswered > 0 ? totalCorrect / totalAnswered : 0,
  };
}

/**
 * True when diagnostic evidence is strong enough to steer the recommendation.
 * Requires a completed diagnostic in this subject with enough per-topic answers
 * to produce a weakest-topic verdict.
 */
export function hasDiagnosticEvidence(
  quizHistory: Array<{ mode: PracticeMode; subjectId?: string; date: number }>,
  subjectId: string | undefined,
): boolean {
  return quizHistory.some(
    (entry) =>
      entry.mode === DIAGNOSTIC_MODE &&
      entry.subjectId === subjectId,
  );
}

/**
 * Weakest topic from diagnostic evidence, falling back to per-topic aggregates
 * when the diagnostic's own per-topic breakdown is not stored. Returns null
 * when no topic has enough evidence to act on.
 */
export function weakestTopicFromProgress(
  subjectTopics: Topic[],
  topicProgress: Record<string, TopicProgress>,
): string | null {
  const scored: { topicId: string; accuracy: number; total: number }[] = [];
  for (const topic of subjectTopics) {
    const progress = topicProgress[topic.id];
    if (!progress) continue;
    const sessions = progress.recentSessions ?? [];
    const correct = sessions.length > 0
      ? sessions.reduce((sum, s) => sum + s.correct, 0)
      : progress.quizCorrect;
    const total = sessions.length > 0
      ? sessions.reduce((sum, s) => sum + s.total, 0)
      : progress.quizTotal;
    if (total < DIAGNOSTIC_MIN_TOPIC_ANSWERS) continue;
    scored.push({ topicId: topic.id, accuracy: correct / total, total });
  }
  if (scored.length === 0) return null;
  scored.sort((a, b) => a.accuracy - b.accuracy || b.total - a.total);
  return scored[0].topicId;
}
