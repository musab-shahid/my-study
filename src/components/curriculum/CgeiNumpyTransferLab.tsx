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

const ACTIVITY_VERSION = 1;
const RUNTIME_VERSION = 'bundled Pyodide worker; exact runtime version not exposed';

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
            const parsed = JSON.parse(draft) as { source?: string; explanation?: string };
            if (parsed.source) {
              sourceRef.current = parsed.source;
              setSource(parsed.source);
            }
            if (parsed.explanation) setExplanation(parsed.explanation);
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

  const persistDraft = (nextSource = source, nextExplanation = explanation) => {
    try {
      localStorage.setItem(DRAFT_KEY, JSON.stringify({ source: nextSource, explanation: nextExplanation }));
    } catch { /* ignore */ }
  };

  const run = async () => {
    if (!attemptRef.current || status === 'running') return;
    const runSource = source;
    const runStartedAt = Date.now();
    const generation = ++generationRef.current;
    setStatus('running');
    setHasExecuted(false);
    lastHashRef.current = null;
    setStdout('Starting local Python runtime and loading NumPy…');
    try {
      if (!runnerRef.current) {
        runnerRef.current = createPythonLabRunner({ createWorker: createPythonLabWorker, timeoutMs: 30_000 });
      }
      const result = await runnerRef.current.run(runSource);
      if (generation !== generationRef.current) return;
      setStdout(result.stdout || '(no output)');
      setStderrShown(result.stderr);
      setStatus('complete');
      const hash = await sha256Text(runSource);
      lastHashRef.current = hash;
      setHasExecuted(await sha256Text(sourceRef.current) === hash);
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
      await getDefaultActivityEvidenceLog().append(event);
      sequenceRef.current = seq + 1;
      runCountRef.current += 1;
    } catch (err) {
      if (generation !== generationRef.current) return;
      const message = err instanceof Error ? err.message : 'Python execution failed.';
      setStdout('');
      setStderrShown(message);
      // Worker/runtime load failures are app infrastructure problems, not
      // learner mistakes: they show an error but never record execution
      // evidence, so a runtime outage cannot look like failed learning.
      const infrastructureFailure = err instanceof PythonLabRunnerError
        && (err.code === 'WORKER_FAILED' || err.code === 'PROTOCOL_ERROR' || err.code === 'DISPOSED');
      setStatus('error');
      lastHashRef.current = null;
      setHasExecuted(false);
      if (!infrastructureFailure) {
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
          outcome: err instanceof PythonLabRunnerError && err.code === 'TIMEOUT' ? 'timeout' : 'error',
          durationMs: Date.now() - runStartedAt,
          runtimeVersion: RUNTIME_VERSION,
        };
        await getDefaultActivityEvidenceLog().append(event);
        sequenceRef.current = seq + 1;
        runCountRef.current += 1;
      }
      runnerRef.current?.dispose();
      runnerRef.current = null;
    }
  };

  const stop = () => {
    generationRef.current += 1;
    runnerRef.current?.dispose();
    runnerRef.current = null;
    lastHashRef.current = null;
    setHasExecuted(false);
    setStatus('idle');
    setStderrShown('');
  };

  const save = async () => {
    if (!attemptRef.current || attemptSaved || submissionInFlightRef.current || !explanation.trim() || !lastHashRef.current) {
      setError('Run the current code and write an explanation before saving.');
      return;
    }
    submissionInFlightRef.current = true;
    try {
      const sourceSnapshot = source;
      const sourceSha256 = await sha256Text(sourceSnapshot);
      if (lastHashRef.current !== sourceSha256) {
        throw new Error('Run the current code before saving the transfer attempt.');
      }
      const seq = sequenceRef.current;
      const responseId = createActivityEvidenceEventId(attemptRef.current.attemptId, seq);
      const response: ActivityEvidenceEvent = {
        schemaVersion: ACTIVITY_EVIDENCE_SCHEMA_VERSION,
        id: responseId,
        sequence: seq,
        attemptId: attemptRef.current.attemptId,
        sessionId: attemptRef.current.sessionId,
        activityId: ACTIVITY_ID,
        objectiveIds: NUMPY_TRANSFER_ACTIVITY.objectiveIds,
        activityVersion: ACTIVITY_VERSION,
        occurredAt: Date.now(),
        kind: 'response_submitted',
        responseType: 'rainfall-interpretation',
        value: explanation.trim(),
      };
      const submission: ActivityEvidenceEvent = {
        schemaVersion: ACTIVITY_EVIDENCE_SCHEMA_VERSION,
        id: createActivityEvidenceEventId(attemptRef.current.attemptId, seq + 1),
        sequence: seq + 1,
        attemptId: attemptRef.current.attemptId,
        sessionId: attemptRef.current.sessionId,
        activityId: ACTIVITY_ID,
        objectiveIds: NUMPY_TRANSFER_ACTIVITY.objectiveIds,
        activityVersion: ACTIVITY_VERSION,
        occurredAt: Date.now(),
        kind: 'activity_submitted',
        sourceSnapshot,
        sourceSha256,
        responseEventIds: [responseId],
        assistance: { hintsRevealed: 0, codeRuns: runCountRef.current },
      };
      await getDefaultActivityEvidenceLog().appendMany([response, submission]);
      sequenceRef.current = seq + 2;
      setAttemptSaved(true);
      setError('');
      const events = await getDefaultActivityEvidenceLog().getByAttempt(attemptRef.current.attemptId);
      setSignal(buildPracticalCompetenceSignal(replayActivityAttempt(events, attemptRef.current.attemptId)));
      localStorage.setItem(ATTEMPT_META_KEY, JSON.stringify({ ...attemptRef.current, submitted: true }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save transfer attempt.');
    } finally {
      submissionInFlightRef.current = false;
    }
  };

  const recs = signal ? recommendFromPracticalSignals([signal]) : [];

  return (
    <section className="mt-6 rounded-lg border border-brand-200 bg-white p-4" aria-labelledby="cgei-numpy-transfer-title">
      <h3 id="cgei-numpy-transfer-title" className="text-sm font-semibold text-ink">{NUMPY_TRANSFER_ACTIVITY.title}</h3>
      <p className="mt-1 text-xs leading-relaxed text-muted">{NUMPY_TRANSFER_ACTIVITY.description}</p>
      <p className="mt-1 text-xs text-muted" role="status">{hasExecuted ? 'The current code ran successfully. Edit and run again to refresh its execution evidence.' : 'Run the current code successfully to record an execution attempt.'}</p>
      <label htmlFor="cgei-numpy-transfer-source" className="mt-3 block text-xs font-semibold text-ink">Transfer code</label>
      <textarea
        id="cgei-numpy-transfer-source"
        aria-label="Transfer code"
        value={source}
        disabled={attemptSaved}
        onChange={(e) => { sourceRef.current = e.target.value; setSource(e.target.value); lastHashRef.current = null; setHasExecuted(false); persistDraft(e.target.value, explanation); }}
        rows={12}
        className="mt-1 w-full resize-y rounded border border-border bg-white p-3 font-mono text-xs text-ink"
      />
      <div className="mt-2 flex gap-2">
        <Button type="button" onClick={run} disabled={status === 'running' || attemptSaved}><Play className="mr-1 h-4 w-4" /> Run</Button>
        <Button type="button" variant="secondary" onClick={stop} disabled={status !== 'running'}><Square className="mr-1 h-4 w-4" /> Stop</Button>
      </div>
      <pre className="mt-2 min-h-12 whitespace-pre-wrap rounded bg-slate-950 p-3 font-mono text-xs text-slate-100">{stdout || 'Run to see output.'}</pre>
      {stderr ? <pre className="mt-2 whitespace-pre-wrap rounded bg-slate-950 p-3 font-mono text-xs text-danger-100">{stderr}</pre> : null}
      <label htmlFor="cgei-numpy-transfer-explanation" className="mt-3 block text-xs font-semibold text-ink">Interpretation and limitation</label>
      <textarea
        id="cgei-numpy-transfer-explanation"
        aria-label="Interpretation and limitation"
        value={explanation}
        disabled={attemptSaved}
        onChange={(e) => { setExplanation(e.target.value); persistDraft(source, e.target.value); }}
        rows={3}
        className="mt-1 w-full resize-y rounded border border-border bg-white p-3 text-sm text-ink"
      />
      <Button type="button" onClick={save} disabled={attemptSaved} className="mt-3">{attemptSaved ? 'Transfer attempt saved' : 'Save transfer attempt'}</Button>
      {error && <p className="mt-2 text-xs text-warning-700">{error}</p>}
      {signal && (
        <div className="mt-3 rounded border border-border bg-slate-50 p-3">
          <p className="text-xs text-muted">{signal.summary}</p>
          {recs.map((rec) => (
            <p key={`${rec.kind}-${rec.title}`} className="mt-1 text-xs text-muted"><strong>{rec.title}:</strong> {rec.detail}</p>
          ))}
        </div>
      )}
      <p className="mt-2 text-xs text-muted">This is an unfamiliar problem. A successful submission is descriptive evidence of transfer, not a mastery claim. Evidence stays on this device.</p>
    </section>
  );
}
