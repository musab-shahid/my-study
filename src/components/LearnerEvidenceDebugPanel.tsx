import { useEffect, useState } from 'react';
import { Card, Heading } from '@/components/ui';
import { getDefaultActivityEvidenceLog } from '@/lib/activity-evidence';
import { summarizeLearnerEvidence } from '@/lib/learner-evidence-summary';
import { NUMPY_TRANSFER_ACTIVITY } from '@/lib/practical-retention-and-transfer';
import { recommendFromPracticalSignals } from '@/lib/adaptive-practical-recommendations';
import { checkNumpyAssessmentQuality } from '@/lib/numpy-assessment-quality';
import { useData } from '@/hooks/useData';
import { useSubjectData } from '@/hooks/useSubjectData';

/**
 * Private, descriptive view of quiz vs practical evidence.
 * Does not change any scores or schedules. Intended for authors and debugging.
 */
export function LearnerEvidenceDebugPanel() {
  const { data } = useData();
  const sd = useSubjectData();
  const [summary, setSummary] = useState<ReturnType<typeof summarizeLearnerEvidence> | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const events = await getDefaultActivityEvidenceLog().getAll();
        if (!active) return;
        const topicIds = new Set(sd.topicsFor('all').map((t) => t.id));
        const next = summarizeLearnerEvidence(
          data,
          topicIds.size,
          topicIds,
          events,
          [{ sourceActivityId: 'cgei-ds-a-52-numpy', transferActivityId: NUMPY_TRANSFER_ACTIVITY.activityId }],
        );
        setSummary(next);
      } catch (err) {
        if (active) setError(err instanceof Error ? err.message : 'Could not load practical evidence.');
      }
    })();
    return () => { active = false; };
  }, [data, sd]);

  const quality = checkNumpyAssessmentQuality();
  const recs = summary ? recommendFromPracticalSignals(
    summary.practicalSignals,
    summary.practicalDelayedRetention,
    summary.practicalTransfer,
  ) : [];

  return (
    <Card className="p-card-pad border border-slate-200 mt-6">
      <Heading level={2} className="text-lg font-semibold mb-1">Practical evidence summary (private)</Heading>
      <p className="text-xs text-muted mb-3">Descriptive only. Quiz readiness and practical signals stay separate. Nothing here updates mastery, readiness, or review schedules.</p>
      {error && <p className="text-xs text-warning-700">{error}</p>}
      {!summary && !error && <p className="text-xs text-muted">Loading local practical evidence…</p>}
      {summary && (
        <>
          <p className="text-xs text-muted mb-2">{summary.separationNote}</p>
          <div className="text-xs space-y-1 text-muted">
            <p>Quiz readiness: {summary.quizReadiness ? `${summary.quizReadiness.score} (evidence sufficient: ${summary.quizReadiness.evidenceSufficient})` : 'not computed'}</p>
            <p>Practical attempts with signals: {summary.practicalSignals.length}</p>
            <p>Independent-leaning: {summary.practicalSignals.filter((s) => s.independentLeaning).length}</p>
            {summary.practicalDelayedRetention && (
              <p>Delayed independent practical submissions (≥{summary.practicalDelayedRetention.minDelayDays} days): {summary.practicalDelayedRetention.n}</p>
            )}
            {summary.practicalTransfer && (
              <p>Transfer observations: {summary.practicalTransfer.observations}</p>
            )}
          </div>
          {recs.length > 0 && (
            <div className="mt-3">
              <p className="text-xs font-semibold text-ink">Descriptive next steps</p>
              <ul className="mt-1 list-disc pl-4 text-xs text-muted space-y-1">
                {recs.map((rec) => <li key={rec.kind}><strong>{rec.title}.</strong> {rec.detail}</li>)}
              </ul>
            </div>
          )}
        </>
      )}
      <div className="mt-3 text-xs text-muted">
        <p className="font-semibold text-ink">NumPy assessment quality (structural)</p>
        <p>{quality.disclaimer}</p>
        <ul className="mt-1 list-disc pl-4">
          {quality.checks.map((c) => (
            <li key={c.id}>{c.passed ? 'Pass' : 'Open'}: {c.description} — {c.note}</li>
          ))}
        </ul>
      </div>
    </Card>
  );
}
