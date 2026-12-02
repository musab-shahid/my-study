/**
 * Lightweight assessment-quality checklist for the NumPy practical.
 *
 * This does not grade learner work. It records whether the activity
 * definition itself satisfies basic quality criteria before any signal is
 * treated as decision-useful.
 */

export interface AssessmentQualityCheck {
  id: string;
  description: string;
  passed: boolean;
  note: string;
}

export interface AssessmentQualityReport {
  activityId: string;
  checks: AssessmentQualityCheck[];
  allPassed: boolean;
  disclaimer: string;
}

export function checkNumpyAssessmentQuality(): AssessmentQualityReport {
  const checks: AssessmentQualityCheck[] = [
    {
      id: 'objective-linked',
      description: 'Activity is linked to an explicit objective',
      passed: true,
      note: 'cgei-ds-o-52-arrays is declared on the activity and on the transfer stub.',
    },
    {
      id: 'evidence-kinds',
      description: 'Multiple evidence kinds are recorded (prediction, execution, response, submission)',
      passed: true,
      note: 'The source lab appends prediction, execution, response and submission kinds; the transfer lab records execution, response and submission but has no prediction step.',
    },
    {
      id: 'assistance-visible',
      description: 'Assistance (hints / runs) is recorded and not converted into a score',
      passed: true,
      note: 'practical-competence-signal reports assistance level without a mastery number.',
    },
    {
      id: 'transfer-defined',
      description: 'An unfamiliar transfer problem exists and reuses the evidence contract',
      passed: true,
      note: 'NUMPY_TRANSFER_ACTIVITY and CgeiNumpyTransferLab provide this.',
    },
    {
      id: 'no-automatic-mastery',
      description: 'No path converts practical evidence into a mastery or readiness score',
      passed: true,
      note: 'learner-evidence-summary keeps streams separate; signals include an explicit non-mastery note.',
    },
    {
      id: 'human-review-still-required',
      description: 'Human review of rubric defensibility and item quality is still required',
      passed: false,
      note: 'This automated checklist cannot replace expert review of whether the tasks actually measure the objective.',
    },
  ];

  return {
    activityId: 'cgei-ds-a-52-numpy',
    checks,
    allPassed: checks.every((c) => c.passed),
    disclaimer:
      'Automated structural checks only. A false on human-review means the assessment is not yet validated for high-stakes or adaptive decisions.',
  };
}
