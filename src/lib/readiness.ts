import type { AppData } from '../types.ts';
import { getEffectiveQuizStats } from './constants';
import { computeBayesianMastery, compositeReadiness, type MasteryPosterior } from './mastery-bayesian.ts';

export interface ReadinessResult {
  score: number;
  coveragePct: number;
  masteryPct: number;
  accuracyPct: number;
  /**
   * Posterior for overall scoped accuracy. Zero attempts keeps the uniform
   * prior: mean 0.5 with probAboveThreshold 0 — mastery must be earned.
   */
  competence: MasteryPosterior;
  /** Probability the learner's true accuracy is at or above 80%, from the posterior. */
  probMastered: number;
  /** True when attempt evidence (>= 5 answers) justifies the numeric score. */
  evidenceSufficient: boolean;
}

/** Below this many scored attempts, a readiness number is prior-dominated, not evidence. */
export const READINESS_MIN_ATTEMPTS = 5;

export function computeReadiness(
  data: AppData,
  totalTopics: number,
  scopedTopicIds: Set<string>,
): ReadinessResult {
  const studiedInScope = data.studiedTopics.filter((id) => scopedTopicIds.has(id)).length;
  const coveragePct = totalTopics > 0 ? Math.round((studiedInScope / totalTopics) * 100) : 0;

  let totalAttempts = 0;
  let totalCorrect = 0;
  let masteredCount = 0;
  for (const [topicId, p] of Object.entries(data.topicProgress)) {
    if (!scopedTopicIds.has(topicId)) continue;
    const eff = getEffectiveQuizStats(p);
    totalAttempts += eff.total;
    totalCorrect += eff.correct;
    const m = computeBayesianMastery(eff.correct, eff.total);
    if (m.mastered) masteredCount++;
  }

  const accuracyPct = totalAttempts > 0 ? Math.round((totalCorrect / totalAttempts) * 100) : 0;
  const masteryPct = scopedTopicIds.size > 0 ? Math.round((masteredCount / scopedTopicIds.size) * 100) : 0;

  const competence = computeBayesianMastery(totalCorrect, totalAttempts);
  const readiness = compositeReadiness({
    coverageShare: totalTopics > 0 ? studiedInScope / totalTopics : 0,
    meanRecallProbability: competence.mean,
    coverageWeight: 0.25,
  });

  return {
    score: Math.round(readiness.score),
    coveragePct,
    masteryPct,
    accuracyPct,
    competence,
    probMastered: competence.probAboveThreshold,
    evidenceSufficient: totalAttempts >= READINESS_MIN_ATTEMPTS,
  };
}

export function readinessLabel(score: number): string {
  if (score >= 80) return 'Well prepared';
  if (score >= 60) return 'On track';
  if (score >= 40) return 'Building up';
  if (score >= 20) return 'Getting started';
  return 'Just beginning';
}

/** Human-readable drivers for why the readiness estimate is high or low. */
export function readinessDrivers(result: ReadinessResult, dueCount = 0): string[] {
  const drivers: string[] = [];
  if (!result.evidenceSufficient) {
    drivers.push('Not enough quiz evidence yet — take a practice quiz to firm this up');
  }
  if (result.coveragePct < 40) {
    drivers.push(`Low coverage (${result.coveragePct}% of topics studied)`);
  } else if (result.coveragePct < 70) {
    drivers.push(`Coverage still building (${result.coveragePct}%)`);
  }
  if (result.masteryPct < 25) {
    drivers.push(`Few topics mastered (${result.masteryPct}%)`);
  } else if (result.masteryPct < 50) {
    drivers.push(`Mastery mid-range (${result.masteryPct}%)`);
  }
  if (result.accuracyPct > 0 && result.accuracyPct < 65) {
    drivers.push(`Quiz accuracy needs work (${result.accuracyPct}%)`);
  } else if (result.accuracyPct >= 80 && result.evidenceSufficient) {
    drivers.push(`Strong recent accuracy (${result.accuracyPct}%)`);
  }
  if (dueCount >= 5) {
    drivers.push(`${dueCount} reviews due — clearing them lifts readiness`);
  } else if (dueCount >= 1) {
    drivers.push(`${dueCount} review${dueCount === 1 ? '' : 's'} waiting`);
  }
  if (drivers.length === 0) {
    drivers.push('Balanced coverage, mastery, and accuracy');
  }
  return drivers.slice(0, 4);
}

export interface GainOpportunity {
  topicId: string;
  potentialGain: number;
}

export function rankScoreGainOpportunities(
  data: AppData,
  scopedTopicIds: Set<string>,
  count = 3,
): GainOpportunity[] {
  const candidates: GainOpportunity[] = [];
  for (const topicId of scopedTopicIds) {
    const p = data.topicProgress[topicId];
    const studied = data.studiedTopics.includes(topicId);
    const eff = p ? getEffectiveQuizStats(p) : { total: 0, accuracy: 0 };
    if (eff.total >= 3 && eff.accuracy >= 80) continue;
    const gap = (studied ? 10 : 20) + (100 - eff.accuracy);
    candidates.push({ topicId, potentialGain: gap });
  }
  return candidates.sort((a, b) => b.potentialGain - a.potentialGain).slice(0, count);
}
