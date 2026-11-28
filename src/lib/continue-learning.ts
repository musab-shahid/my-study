import type { PracticeMode, Topic, TopicProgress } from '@/types';
import { hasDiagnosticEvidence, weakestTopicFromProgress } from '@/lib/diagnostic-placement';

interface Input {
  subjectTopics: Topic[];
  lastOpenedTopicId: string | null | undefined;
  studiedTopicIds: string[];
  topicProgress: Record<string, TopicProgress>;
  resolveTopic: (id: string) => Topic | undefined;
  /** All quiz history entries, used to detect completed placement diagnostics. */
  quizHistory?: Array<{ mode: PracticeMode; subjectId?: string; date: number }>;
  subjectId?: string;
}

export function selectContinueLearningTopic(input: Input): Topic | null {
  const { subjectTopics, lastOpenedTopicId, studiedTopicIds, topicProgress, resolveTopic } = input;

  if (subjectTopics.length === 0) return null;

  if (lastOpenedTopicId) {
    const lastTopic = resolveTopic(lastOpenedTopicId);
    if (lastTopic && subjectTopics.some((t) => t.id === lastOpenedTopicId)) {
      return lastTopic;
    }
  }

  // Placement evidence overrides "first unstudied lesson": when the learner has
  // completed a diagnostic in this subject, point them at their weakest topic
  // instead of the first one in list order.
  const diagnosticHistory = input.quizHistory ?? [];
  if (hasDiagnosticEvidence(diagnosticHistory, input.subjectId)) {
    const weakestId = weakestTopicFromProgress(subjectTopics, topicProgress);
    if (weakestId) {
      const weakest = resolveTopic(weakestId);
      if (weakest) return weakest;
    }
  }

  const studiedInSubject = subjectTopics
    .filter((t) => studiedTopicIds.includes(t.id) && t.content)
    .map((t) => ({ topic: t, progress: topicProgress[t.id] }))
    .filter((x) => x.progress?.lastStudied)
    .sort((a, b) => (b.progress!.lastStudied! > a.progress!.lastStudied! ? 1 : -1));
  if (studiedInSubject.length > 0) return studiedInSubject[0].topic;

  const firstUnstudied = subjectTopics.find((t) => !studiedTopicIds.includes(t.id) && t.content);
  if (firstUnstudied) return firstUnstudied;

  const firstWithContent = subjectTopics.find((t) => t.content);
  return firstWithContent ?? null;
}

