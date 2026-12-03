import { useEffect, useRef, useState } from 'react';
import { Play, Square } from 'lucide-react';
import { Button } from '@/components/ui';
import { createPythonLabRunner, PythonLabRunnerError } from '@/lib/cgei-python-runner';
import { createPythonLabWorker } from '@/lib/cgei-python-worker';
import {
  ACTIVITY_EVIDENCE_SCHEMA_VERSION,
  createActivityEvidenceEventId,
  getDefaultActivityEvidenceLog,
  replayActivityAttempt,
  type ActivityEvidenceEvent,
} from '@/lib/activity-evidence';
import { buildPracticalCompetenceSignal, type PracticalCompetenceSignal } from '@/lib/practical-competence-signal';
import { NUMPY_TRANSFER_ACTIVITY } from '@/lib/practical-retention-and-transfer';
import { recommendFromPracticalSignals } from '@/lib/adaptive-practical-recommendations';

const ACTIVITY_ID = NUMPY_TRANSFER_ACTIVITY.activityId;
const ATTEMPT_META_KEY = 'my-study-cgei-numpy-transfer-attempt-v1';
const DRAFT_KEY = 'my-study-cgei-numpy-transfer-draft-v1';

type Meta = { attemptId: string; sessionId: string; submitted: boolean };

const ACTIVITY_VERSION = 2;
const RUNTIME_VERSION = 'bundled Pyodide worker; exact runtime version not exposed';
const EXPECTED_VALID_COUNTS = [3, 2, 3] as const;
const EXPECTED_RAINFALL_MEANS = [25 / 3, 5, 19 / 3] as const;
const NUMERIC_TOLERANCE = 0.01;

function parseNumericList(value: string): number[] {
  return value.trim().split(/[,\s]+/).filter(Boolean).map(Number);
}

function matchesExpected(
  actual: number[],
  expected: readonly number[],
  tolerance = 0,
): boolean {
  return actual.length === expected.length
    && actual.every((value, index) => Number.isFinite(value) && Math.abs(value - expected[index]) <= tolerance);
}

async function sha256Text(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

export function CgeiNumpyTransferLab() {
  const [source, setSource] = useState(NUMPY_TRANSFER_ACTIVITY.starterPrompt);
  const [stdout, setStdout] = useState('');
  const [stderr, setStderrShown] = useState('');
  const [status, setStatus] = useState<'idle' | 'running' | 'complete' | 'error'>('idle');
  const [explanation, setExplanation] = useState('');
  const [rainfallCounts, setRainfallCounts] = useState('');
  const [rainfallMeans, setRainfallMeans] = useState('');
  const [rainfallFeedback, setRainfallFeedback] = useState('');
  const [calculationCheckPassed, setCalculationCheckPassed] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [attemptSaved, setAttemptSaved] = useState(false);
  const [signal, setSignal] = useState<PracticalCompetenceSignal | null>(null);
  const [error, setError] = useState('');
  const [hasExecuted, setHasExecuted] = useState(false);
  const attemptRef = useRef<Meta | null>(null);
  const sequenceRef = useRef(0);
  const runCountRef = useRef(0);
  const lastHashRef = useRef<string | null>(null);
  const submissionInFlightRef = useRef(false);
  const generationRef = useRef(0);
  const runnerRef = useRef<ReturnType<typeof createPythonLabRunner> | null>(null);
  const sourceRef = useRef(NUMPY_TRANSFER_ACTIVITY.starterPrompt);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        let meta: Meta | null = null;
        try {
          const raw = localStorage.getItem(ATTEMPT_META_KEY);
          if (raw) meta = JSON.parse(raw) as Meta;
        } catch { /* ignore */ }
        if (!meta?.attemptId) {
          meta = { attemptId: crypto.randomUUID(), sessionId: crypto.randomUUID(), submitted: false };
          localStorage.setItem(ATTEMPT_META_KEY, JSON.stringify(meta));
        }
        if (!active) return;
        attemptRef.current = meta;
        const events = await getDefaultActivityEvidenceLog().getByAttempt(meta.attemptId);
        sequenceRef.current = events.length ? Math.max(...events.map((e) => e.sequence)) + 1 : 0;
        runCountRef.current = events.filter((e) => e.kind === 'code_executed').length;
        setAttemptSaved(events.some((e) => e.kind === 'activity_submitted'));
        if (events.some((e) => e.kind === 'activity_submitted')) {
          try {
            setSignal(buildPracticalCompetenceSignal(replayActivityAttempt(events, meta.attemptId)));
          } catch { setSignal(null); }
        }
        try {
          const draft = localStorage.getItem(DRAFT_KEY);
          if (draft) {
            const parsed = JSON.parse(draft) as { source?: string; explanation?: string; rainfallCounts?: string; rainfallMeans?: string };
            if (parsed.source) {
              sourceRef.current = parsed.source;
              setSource(parsed.source);
            }
            if (typeof parsed.explanation === 'string') setExplanation(parsed.explanation);
            if (typeof parsed.rainfallCounts === 'string') setRainfallCounts(parsed.rainfallCounts);
            if (typeof parsed.rainfallMeans === 'string') setRainfallMeans(parsed.rainfallMeans);
          }
        } catch { /* ignore */ }
        // Restore the fingerprint of the last executed run so an unedited
        // draft does not force a re-run after a page reload.
        const codeRuns = events.filter((e) => e.kind === 'code_executed');
        const latestRun = codeRuns[codeRuns.length - 1];
        if (latestRun?.kind === 'code_executed' && latestRun.outcome === 'success') {
          lastHashRef.current = latestRun.sourceSha256;
          const currentHash = await sha256Text(sourceRef.current);
          if (active) setHasExecuted(currentHash === latestRun.sourceSha256);
        } else if (active) {
          lastHashRef.current = null;
          setHasExecuted(false);
        }
        if (events.length === 0) {
          const started: ActivityEvidenceEvent = {
            schemaVersion: ACTIVITY_EVIDENCE_SCHEMA_VERSION,
            id: createActivityEvidenceEventId(meta.attemptId, 0),
            sequence: 0,
            attemptId: meta.attemptId,
            sessionId: meta.sessionId,
            activityId: ACTIVITY_ID,
            objectiveIds: NUMPY_TRANSFER_ACTIVITY.objectiveIds,
            activityVersion: ACTIVITY_VERSION,
            occurredAt: Date.now(),
            kind: 'activity_started',
          };
          await getDefaultActivityEvidenceLog().append(started);
          sequenceRef.current = 1;
        }
      } catch (err) {
        if (active) setError(err instanceof Error ? err.message : 'Could not prepare transfer evidence.');
      }
    })();
    return () => { active = false; };
  }, []);

  const persistDraft = (
    nextSource = source,
    nextExplanation = explanation,
    nextCounts = rainfallCounts,
    nextMeans = rainfallMeans,
  ) => {
    try {
      localStorage.setItem(DRAFT_KEY, JSON.stringify({
        source: nextSource,
        explanation: nextExplanation,
        rainfallCounts: nextCounts,
        rainfallMeans: nextMeans,
      }));
    } catch { /* ignore */ }
  };

  const run = async () => {
    if (!attemptRef.current || status === 'running' || attemptSaved) return;
    const runSource = source;
    const runStartedAt = Date.now();
    const generation = ++generationRef.current;
    setStatus('running');
    setStdout('Starting local Python runtime and loading NumPy…');
    setStderrShown('');
    setError('');
    setHasExecuted(false);
    setCalculationCheckPassed(false);
    setRainfallFeedback('');
    lastHashRef.current = null;

    if (!runnerRef.current) {
      runnerRef.current = createPythonLabRunner({ createWorker: createPythonLabWorker, timeoutMs: 30_000 });
    }

    let result: Awaited<ReturnType<NonNullable<typeof runnerRef.current>['run']>>;
    try {
      result = await runnerRef.current.run(runSource);
    } catch (err) {
      if (generation !== generationRef.current) return;
      const message = err instanceof Error ? err.message : 'Python execution failed.';
      setStdout('');
      setStderrShown(message);
      setStatus('error');

      // Only Python exceptions and execution timeouts describe a learner
      // execution attempt. Worker/runtime/protocol failures are infrastructure
      // failures and must not be misclassified as learner errors.
      const learnerExecutionFailure = err instanceof PythonLabRunnerError
        && (err.code === 'PYTHON_ERROR' || err.code === 'TIMEOUT');
      if (learnerExecutionFailure) {
        try {
          const hash = await sha256Text(runSource);
          const seq = sequenceRef.current;
          const event: ActivityEvidenceEvent = {
            schemaVersion: ACTIVITY_EVIDENCE_SCHEMA_VERSION,
            id: createActivityEvidenceEventId(attemptRef.current.attemptId, seq),
            sequence: seq,
            attemptId: attemptRef.current.attemptId,
            sessionId: attemptRef.current.sessionId,
            activityId: ACTIVITY_ID,
            objectiveIds: NUMPY_TRANSFER_ACTIVITY.objectiveIds,
            activityVersion: ACTIVITY_VERSION,
            occurredAt: Date.now(),
            kind: 'code_executed',
            sourceSha256: hash,
            outcome: err.code === 'TIMEOUT' ? 'timeout' : 'error',
            durationMs: Date.now() - runStartedAt,
            runtimeVersion: RUNTIME_VERSION,
          };
          await getDefaultActivityEvidenceLog().append(event);
          sequenceRef.current = seq + 1;
          runCountRef.current += 1;
        } catch (persistError) {
          setError(persistError instanceof Error
            ? `The Python error occurred, but its evidence could not be saved: ${persistError.message}`
            : 'The Python error occurred, but its evidence could not be saved.');
        }
      } else {
        setError(message);
      }
      runnerRef.current?.dispose();
      runnerRef.current = null;
      return;
    }

    if (generation !== generationRef.current) return;
    setStdout(result.stdout || '(no output)');
    setStderrShown(result.stderr);
    const hash = await sha256Text(runSource);
    const seq = sequenceRef.current;
    const event: ActivityEvidenceEvent = {
      schemaVersion: ACTIVITY_EVIDENCE_SCHEMA_VERSION,
      id: createActivityEvidenceEventId(attemptRef.current.attemptId, seq),
      sequence: seq,
      attemptId: attemptRef.current.attemptId,
      sessionId: attemptRef.current.sessionId,
      activityId: ACTIVITY_ID,
      objectiveIds: NUMPY_TRANSFER_ACTIVITY.objectiveIds,
      activityVersion: ACTIVITY_VERSION,
      occurredAt: Date.now(),
      kind: 'code_executed',
      sourceSha256: hash,
      outcome: 'success',
      durationMs: Date.now() - runStartedAt,
      runtimeVersion: RUNTIME_VERSION,
    };
    try {
      await getDefaultActivityEvidenceLog().append(event);
    } catch (persistError) {
      setStatus('error');
      setError(persistError instanceof Error
        ? `Code ran, but execution evidence could not be saved: ${persistError.message}`
        : 'Code ran, but execution evidence could not be saved.');
      return;
    }
    sequenceRef.current = seq + 1;
    runCountRef.current += 1;
    lastHashRef.current = hash;
    setHasExecuted(await sha256Text(sourceRef.current) === hash);
    setStatus('complete');
  };
  const stop = () => {
    generationRef.current += 1;
    runnerRef.current?.dispose();
    runnerRef.current = null;
    lastHashRef.current = null;
    setHasExecuted(false);
    setCalculationCheckPassed(false);
    setRainfallFeedback('');
    setStatus('idle');
    setStderrShown('');
  };

  const checkRainfallCalculations = () => {
    setCalculationCheckPassed(false);
    if (!hasExecuted || !lastHashRef.current) {
      setRainfallFeedback('Run the current code successfully before checking its numerical results.');
      return;
    }
    const counts = parseNumericList(rainfallCounts);
    const means = parseNumericList(rainfallMeans);
    const countsMatch = matchesExpected(counts, EXPECTED_VALID_COUNTS);
    const meansMatch = matchesExpected(means, EXPECTED_RAINFALL_MEANS, NUMERIC_TOLERANCE);
    if (countsMatch && meansMatch) {
      setCalculationCheckPassed(true);
      setRainfallFeedback('Numerical checks match: 3, 2, and 3 valid days; station means approximately 8.33, 5.00, and 6.33 mm.');
      setError('');
    } else {
      setRainfallFeedback('Not yet. Check all three stations, exclude both NaN and -9999, and divide each station total by its own valid count.');
    }
  };

  const save = async () => {
    if (!attemptRef.current || attemptSaved || submissionInFlightRef.current || isSubmitting
      || !explanation.trim() || !hasExecuted || !calculationCheckPassed || !lastHashRef.current) {
      setError('Run the current code successfully, check the correct rainfall counts and means, and write an interpretation before saving.');
      return;
    }
    submissionInFlightRef.current = true;
    setIsSubmitting(true);
    try {
      const sourceSnapshot = source;
      const sourceSha256 = await sha256Text(sourceSnapshot);
      if (lastHashRef.current !== sourceSha256 || !hasExecuted || !calculationCheckPassed) {
        throw new Error('Run the current code and recheck its numerical results before saving.');
      }
      const counts = parseNumericList(rainfallCounts);
      const means = parseNumericList(rainfallMeans);
      if (!matchesExpected(counts, EXPECTED_VALID_COUNTS)
        || !matchesExpected(means, EXPECTED_RAINFALL_MEANS, NUMERIC_TOLERANCE)) {
        throw new Error('The rainfall results no longer match the required numerical checks.');
      }

      const seq = sequenceRef.current;
      const countsResponseId = createActivityEvidenceEventId(attemptRef.current.attemptId, seq);
      const meansResponseId = createActivityEvidenceEventId(attemptRef.current.attemptId, seq + 1);
      const interpretationResponseId = createActivityEvidenceEventId(attemptRef.current.attemptId, seq + 2);
      const responseBase = {
        schemaVersion: ACTIVITY_EVIDENCE_SCHEMA_VERSION,
        attemptId: attemptRef.current.attemptId,
        sessionId: attemptRef.current.sessionId,
        activityId: ACTIVITY_ID,
        objectiveIds: NUMPY_TRANSFER_ACTIVITY.objectiveIds,
        activityVersion: ACTIVITY_VERSION,
      };
      const responses: ActivityEvidenceEvent[] = [
        {
          ...responseBase,
          id: countsResponseId,
          sequence: seq,
          occurredAt: Date.now(),
          kind: 'response_submitted',
          responseType: 'numpy-transfer-valid-counts',
          value: counts,
        },
        {
          ...responseBase,
          id: meansResponseId,
          sequence: seq + 1,
          occurredAt: Date.now(),
          kind: 'response_submitted',
          responseType: 'numpy-transfer-means',
          value: means,
        },
        {
          ...responseBase,
          id: interpretationResponseId,
          sequence: seq + 2,
          occurredAt: Date.now(),
          kind: 'response_submitted',
          responseType: 'rainfall-interpretation',
          value: explanation.trim(),
        },
      ];
      const submission: ActivityEvidenceEvent = {
        ...responseBase,
        id: createActivityEvidenceEventId(attemptRef.current.attemptId, seq + 3),
        sequence: seq + 3,
        occurredAt: Date.now(),
        kind: 'activity_submitted',
        sourceSnapshot,
        sourceSha256,
        responseEventIds: [countsResponseId, meansResponseId, interpretationResponseId],
        assistance: { hintsRevealed: 0, codeRuns: runCountRef.current },
      };
      await getDefaultActivityEvidenceLog().appendMany([...responses, submission]);
      sequenceRef.current = seq + 4;
      setAttemptSaved(true);
      setError('');
      const events = await getDefaultActivityEvidenceLog().getByAttempt(attemptRef.current.attemptId);
      setSignal(buildPracticalCompetenceSignal(replayActivityAttempt(events, attemptRef.current.attemptId)));
      try {
        localStorage.setItem(ATTEMPT_META_KEY, JSON.stringify({ ...attemptRef.current, submitted: true }));
      } catch {
        setError('The transfer attempt was saved, but its local resume marker could not be updated.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save transfer attempt.');
    } finally {
      submissionInFlightRef.current = false;
      setIsSubmitting(false);
    }
  };
  const recs = signal ? recommendFromPracticalSignals([signal]) : [];

  useEffect(() => () => {
    generationRef.current += 1;
    runnerRef.current?.dispose();
    runnerRef.current = null;
  }, []);

  return (
    <section role="region" aria-labelledby="cgei-numpy-transfer-lab-title" className="mt-6 rounded-lg border border-brand-200 bg-white p-4">
      <h3 id="cgei-numpy-transfer-lab-title" className="text-sm font-semibold text-ink">{NUMPY_TRANSFER_ACTIVITY.title}</h3>
      <p className="mt-1 text-xs leading-relaxed text-muted">{NUMPY_TRANSFER_ACTIVITY.description}</p>
      <label htmlFor="cgei-numpy-transfer-source" className="mt-3 block text-xs font-semibold text-ink">Transfer code</label>
      <textarea
        id="cgei-numpy-transfer-source"
        aria-label="Transfer code"
        value={source}
        disabled={attemptSaved || isSubmitting}
        onChange={(e) => {
          const nextSource = e.target.value;
          sourceRef.current = nextSource;
          setSource(nextSource);
          lastHashRef.current = null;
          setHasExecuted(false);
          setCalculationCheckPassed(false);
          setRainfallFeedback('Code changed. Run it again and recheck the numerical results.');
          persistDraft(nextSource, explanation, rainfallCounts, rainfallMeans);
        }}
        rows={12}
        className="mt-1 w-full resize-y rounded border border-border bg-white p-3 font-mono text-xs text-ink"
      />
      <div className="mt-2 flex gap-2">
        <Button type="button" onClick={run} disabled={status === 'running' || attemptSaved || isSubmitting}><Play className="mr-1 h-4 w-4" /> Run</Button>
        <Button type="button" variant="secondary" onClick={stop} disabled={status !== 'running'}><Square className="mr-1 h-4 w-4" /> Stop</Button>
      </div>
      <pre className="mt-2 min-h-12 whitespace-pre-wrap rounded bg-slate-950 p-3 font-mono text-xs text-slate-100">{stdout || 'Run to see output.'}</pre>
      {stderr ? <pre className="mt-2 whitespace-pre-wrap rounded bg-slate-950 p-3 font-mono text-xs text-danger-100">{stderr}</pre> : null}
      <p className="mt-1 text-xs text-muted" role="status">{hasExecuted ? 'The current code ran successfully. Edit and run again to refresh its execution evidence.' : 'Run the current code successfully to record an execution attempt.'}</p>
      <section className="mt-3 rounded border border-border bg-surface-muted p-3" aria-labelledby="cgei-numpy-transfer-check-title">
        <h4 id="cgei-numpy-transfer-check-title" className="text-xs font-semibold text-ink">Check your numerical results</h4>
        <p className="mt-1 text-xs text-muted">Enter the valid-day counts and means produced by your code, in station order A, B, C.</p>
        <label htmlFor="cgei-numpy-transfer-counts" className="mt-3 block text-xs font-medium text-ink">Transfer valid-day counts (A, B, C)</label>
        <input
          id="cgei-numpy-transfer-counts"
          aria-label="Transfer valid-day counts (A, B, C)"
          value={rainfallCounts}
          disabled={attemptSaved || isSubmitting}
          onChange={(e) => {
            setRainfallCounts(e.target.value);
            setCalculationCheckPassed(false);
            setRainfallFeedback('Results changed. Check the numerical results again.');
            persistDraft(source, explanation, e.target.value, rainfallMeans);
          }}
          placeholder="3, 2, 3"
          className="mt-1 w-full rounded border border-border bg-white p-2 text-sm text-ink"
        />
        <label htmlFor="cgei-numpy-transfer-means" className="mt-3 block text-xs font-medium text-ink">Transfer mean rainfall in millimetres (A, B, C)</label>
        <input
          id="cgei-numpy-transfer-means"
          aria-label="Transfer mean rainfall in millimetres (A, B, C)"
          value={rainfallMeans}
          disabled={attemptSaved || isSubmitting}
          onChange={(e) => {
            setRainfallMeans(e.target.value);
            setCalculationCheckPassed(false);
            setRainfallFeedback('Results changed. Check the numerical results again.');
            persistDraft(source, explanation, rainfallCounts, e.target.value);
          }}
          placeholder="8.33, 5.00, 6.33"
          className="mt-1 w-full rounded border border-border bg-white p-2 text-sm text-ink"
        />
        <Button type="button" variant="secondary" onClick={checkRainfallCalculations} disabled={!hasExecuted || attemptSaved || isSubmitting} className="mt-3">
          Check transfer calculations
        </Button>
        {rainfallFeedback && <p className="mt-2 text-xs text-muted" role="status">{rainfallFeedback}</p>}
        <p className="mt-2 text-xs text-muted">This checks the numerical values you enter; it does not automatically inspect your code's method. Your source snapshot and responses are retained for review.</p>
      </section>
      <label htmlFor="cgei-numpy-transfer-explanation" className="mt-3 block text-xs font-semibold text-ink">Interpretation and limitation</label>
      <textarea
        id="cgei-numpy-transfer-explanation"
        aria-label="Interpretation and limitation"
        value={explanation}
        disabled={attemptSaved || isSubmitting}
        onChange={(e) => {
          setExplanation(e.target.value);
          persistDraft(source, e.target.value, rainfallCounts, rainfallMeans);
        }}
        rows={3}
        className="mt-1 w-full resize-y rounded border border-border bg-white p-3 text-sm text-ink"
      />
      <Button
        type="button"
        onClick={save}
        disabled={attemptSaved || isSubmitting || !hasExecuted || !calculationCheckPassed || !explanation.trim()}
        className="mt-3"
      >
        {attemptSaved ? 'Transfer attempt saved' : isSubmitting ? 'Saving transfer attempt…' : 'Save transfer attempt'}
      </Button>
      {error && <p className="mt-2 text-xs text-warning-700">{error}</p>}
      {signal && (
        <div className="mt-3 rounded border border-border bg-slate-50 p-3">
          <p className="text-xs text-muted">{signal.summary}</p>
          {recs.map((rec) => (
            <p key={`${rec.kind}-${rec.title}`} className="mt-1 text-xs text-muted"><strong>{rec.title}:</strong> {rec.detail}</p>
          ))}
        </div>
      )}
      <p className="mt-2 text-xs text-muted">This is an unfamiliar problem. A checked numerical response plus a saved code attempt is descriptive transfer evidence, not a mastery claim. Evidence stays on this device.</p>
    </section>
  );
}
