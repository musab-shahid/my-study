import { useEffect, useRef, useState } from 'react';
import { Play, RotateCcw, Square } from 'lucide-react';
import { Button, Card, Heading } from '@/components/ui';
import { createPythonLabRunner, PythonLabRunnerError } from '@/lib/cgei-python-runner';
import { createPythonLabWorker } from '@/lib/cgei-python-worker';
import {
  ACTIVITY_EVIDENCE_SCHEMA_VERSION,
  createActivityEvidenceEventId,
  getDefaultActivityEvidenceLog,
  replayActivityAttempt,
  type ActivityEvidenceEvent,
  type ActivityEvidenceEnvelope,
  type ActivityEvidenceResponseType,
} from '@/lib/activity-evidence';
import {
  CgeiLabArtifactError,
  loadCgeiLabArtifact,
  restorePreviousCgeiLabArtifact,
  saveCgeiLabArtifact,
} from '@/lib/cgei-lab-artifacts';
import {
  buildPracticalCompetenceSignal,
  type PracticalCompetenceSignal,
} from '@/lib/practical-competence-signal';

const NUMPY_ACTIVITY_ID = 'cgei-ds-a-52-numpy';
const NUMPY_ASSESSMENT_ID = 'cgei-ds-assess-52-arrays';
const NUMPY_OBJECTIVE_IDS = ['cgei-ds-o-52-arrays'];
const NUMPY_ATTEMPT_META_KEY = 'my-study-cgei-numpy-attempt-v1';
const NUMPY_RESPONSE_DRAFT_KEY = 'my-study-cgei-numpy-response-draft-v1';
const NUMPY_ACTIVITY_VERSION = 2;

type NumpyAttemptMeta = { attemptId: string; sessionId: string; submitted: boolean };
type NumpyResponseDraft = {
  attemptId: string;
  prediction: string;
  revealedHint: number;
  diagnosis: string;
  shapeAxisRationale: string;
  missingnessRationale: string;
  reproducibilityRationale: string;
  rainfallCounts: string;
  rainfallMeans: string;
  rainfallInterpretation: string;
};
type NewActivityEvidenceEvent = ActivityEvidenceEvent extends infer Event
  ? Event extends ActivityEvidenceEvent ? Omit<Event, keyof ActivityEvidenceEnvelope> : never
  : never;

async function sha256Text(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

const STARTER_CODE = `import numpy as np

# Environmental observations: (time, latitude, longitude)
baseline = np.array([
    [24.0, 25.0, 26.0],
    [24.5, 25.5, 26.5],
])
time_offset = np.array([0.0, 1.0])[:, None, None]
temperature = baseline[None, :, :] + time_offset

# 1. Predict and verify the shape before aggregating.
print("shape:", temperature.shape)  # (time, latitude, longitude)

# 2. Aggregate over time (axis 0), not over the spatial dimensions.
time_mean = np.mean(temperature, axis=0)
print("time mean:\\n", time_mean)

# 3. Broadcasting works when trailing dimensions are equal or one.
assert temperature.shape == (2, 2, 3)
try:
    incompatible = np.ones((2, 3)) + np.ones((4,))
except ValueError as error:
    print("incompatible broadcast:", type(error).__name__, error)

# 4. Build a QA mask: valid means neither NaN nor the product fill value.
observations = temperature.copy()
observations[0, 0, 1] = np.nan
observations[1, 1, 2] = -9999
valid = np.isfinite(observations) & (observations != -9999)
clean = np.where(valid, observations, np.nan)
cell_mean = np.nanmean(clean, axis=0)
valid_count = valid.sum(axis=0)
print("valid counts:\\n", valid_count)
print("cell means:\\n", cell_mean)

# 5. A seeded Generator makes simulated perturbations reproducible.
rng = np.random.default_rng(seed=52)
perturbation = rng.normal(0, 0.2, size=temperature.shape)
print("same seed:", np.array_equal(
    perturbation, np.random.default_rng(seed=52).normal(0, 0.2, size=temperature.shape)
))

# 6. Independent transfer: monthly rainfall at two unfamiliar stations (mm).
# This array has a different shape and a different missingness pattern.
rain_mm = np.array([
    [12.0, 0.0],
    [np.nan, 18.0],
    [-9999.0, 7.0],
    [4.0, np.nan],
])
# TODO: without copying the earlier result, create a valid mask that excludes
# both NaN and -9999. Calculate per-station valid counts and means.
# TODO: explain each denominator and one limitation of this short record.
`;

type RunState = 'idle' | 'running' | 'complete' | 'error';

export function CgeiNumpyLab() {
  const [source, setSource] = useState(STARTER_CODE);
  const [stdout, setStdout] = useState('');
  const [stderr, setStderr] = useState('');
  const [status, setStatus] = useState<RunState>('idle');
  const [errorDetails, setErrorDetails] = useState('');
  const [draftReady, setDraftReady] = useState(false);
  const [saveState, setSaveState] = useState<'loading' | 'idle' | 'saving' | 'saved' | 'error' | 'unavailable' | 'conflict'>('loading');
  const [hasRecovery, setHasRecovery] = useState(false);
  const [conflictSource, setConflictSource] = useState<string | null>(null);
  const [prediction, setPrediction] = useState('');
  const [predictionFeedback, setPredictionFeedback] = useState('');
  const [predictionEvidenceSaved, setPredictionEvidenceSaved] = useState(false);
  const [hasExecuted, setHasExecuted] = useState(false);
  const [revealedHint, setRevealedHint] = useState(0);
  const [diagnosis, setDiagnosis] = useState('');
  const [shapeAxisRationale, setShapeAxisRationale] = useState('');
  const [missingnessRationale, setMissingnessRationale] = useState('');
  const [reproducibilityRationale, setReproducibilityRationale] = useState('');
  const [rainfallCounts, setRainfallCounts] = useState('');
  const [rainfallMeans, setRainfallMeans] = useState('');
  const [rainfallInterpretation, setRainfallInterpretation] = useState('');
  const [rainfallFeedback, setRainfallFeedback] = useState('');
  const [rainfallCheckPassed, setRainfallCheckPassed] = useState(false);
  const [attemptId, setAttemptId] = useState('');
  const [evidenceReady, setEvidenceReady] = useState(false);
  const [attemptSaved, setAttemptSaved] = useState(false);
  const [evidenceError, setEvidenceError] = useState('');
  const [competenceSignal, setCompetenceSignal] = useState<PracticalCompetenceSignal | null>(null);
  const attemptRef = useRef<NumpyAttemptMeta | null>(null);
  const sequenceRef = useRef(0);
  const evidenceQueueRef = useRef<Promise<void>>(Promise.resolve());
  const submissionInFlightRef = useRef(false);
  const codeRunCountRef = useRef(0);
  const lastExecutedSourceHashRef = useRef<string | null>(null);
  const predictionRef = useRef('');
  const hintCountRef = useRef(0);
  const revisionRef = useRef(0);
  const sourceRef = useRef(STARTER_CODE);
  const dirtyRef = useRef(false);
  const storageAvailableRef = useRef(true);
  const conflictRef = useRef(false);
  const runnerRef = useRef<ReturnType<typeof createPythonLabRunner> | null>(null);
  const generationRef = useRef(0);

  const enqueueEvidence = (write: () => Promise<void>): Promise<void> => {
    const next = evidenceQueueRef.current.then(write);
    evidenceQueueRef.current = next.catch((error: unknown) => {
      setEvidenceError(error instanceof Error ? error.message : 'Could not save practical evidence.');
    });
    return next;
  };

  const makeEnvelope = (sequence: number): ActivityEvidenceEnvelope => {
    const attempt = attemptRef.current;
    if (!attempt) throw new Error('The practical attempt has not finished initializing.');
    return {
      schemaVersion: ACTIVITY_EVIDENCE_SCHEMA_VERSION,
      id: createActivityEvidenceEventId(attempt.attemptId, sequence),
      sequence,
      attemptId: attempt.attemptId,
      sessionId: attempt.sessionId,
      activityId: NUMPY_ACTIVITY_ID,
      assessmentId: NUMPY_ASSESSMENT_ID,
      objectiveIds: NUMPY_OBJECTIVE_IDS,
      activityVersion: NUMPY_ACTIVITY_VERSION,
      occurredAt: Date.now(),
    };
  };

  const recordEvent = (event: NewActivityEvidenceEvent): Promise<void> =>
    enqueueEvidence(async () => {
      const sequence = sequenceRef.current;
      const complete = { ...makeEnvelope(sequence), ...event } as ActivityEvidenceEvent;
      await getDefaultActivityEvidenceLog().append(complete);
      sequenceRef.current = sequence + 1;
    });

  const recordExecutionEvent = (event: Extract<NewActivityEvidenceEvent, { kind: 'code_executed' }>) => {
    void recordEvent(event).then(async () => {
      codeRunCountRef.current += 1;
      const isCurrentSuccessfulRun = event.outcome === 'success'
        && await sha256Text(sourceRef.current) === event.sourceSha256;
      lastExecutedSourceHashRef.current = isCurrentSuccessfulRun ? event.sourceSha256 : null;
      setHasExecuted(isCurrentSuccessfulRun);
      if (!isCurrentSuccessfulRun) setRainfallCheckPassed(false);
    }).catch((error: unknown) => {
      setEvidenceError(error instanceof Error ? error.message : 'Code execution provenance could not be saved.');
    });
  };

  const persistResponseDraft = (patch: Partial<Omit<NumpyResponseDraft, 'attemptId'>>) => {
    const attempt = attemptRef.current;
    if (!attempt) return;
    const draft: NumpyResponseDraft = {
      attemptId: attempt.attemptId,
      prediction,
      revealedHint,
      diagnosis,
      shapeAxisRationale,
      missingnessRationale,
      reproducibilityRationale,
      rainfallCounts,
      rainfallMeans,
      rainfallInterpretation,
      ...patch,
    };
    try {
      localStorage.setItem(NUMPY_RESPONSE_DRAFT_KEY, JSON.stringify(draft));
    } catch {
      setEvidenceError('Your written-response draft could not be saved in this browser. Practical evidence submission remains available if storage recovers.');
    }
  };

  const savePracticalAttempt = async () => {
    if (!evidenceReady || attemptSaved || submissionInFlightRef.current || !attemptRef.current) return;
    const counts = rainfallCounts.split(/[,\\s]+/).filter(Boolean).map(Number);
    const means = rainfallMeans.split(/[,\\s]+/).filter(Boolean).map(Number);
    if (!prediction.trim() || predictionFeedback !== 'Correct: (time, latitude, longitude) = (2, 2, 3).'
        || !predictionEvidenceSaved || !hasExecuted || !rainfallCheckPassed
        || !diagnosis.trim() || counts.length !== 2 || counts.some((value) => !Number.isSafeInteger(value) || value < 0)
        || means.length !== 2 || means.some((value) => !Number.isFinite(value))
        || !rainfallInterpretation.trim() || !shapeAxisRationale.trim()
        || !missingnessRationale.trim() || !reproducibilityRationale.trim() || !source.trim()) {
      setEvidenceError('Check a non-empty shape prediction, run the current code draft, verify the rainfall calculations, and complete all seven written responses before saving the attempt.');
      return;
    }
    submissionInFlightRef.current = true;
    try {
      await enqueueEvidence(async () => {
        const log = getDefaultActivityEvidenceLog();
        const responseValues: Array<{ responseType: ActivityEvidenceResponseType; value: string | number[] }> = [
          { responseType: 'broadcasting-diagnosis', value: diagnosis.trim() },
          { responseType: 'rainfall-valid-counts', value: counts },
          { responseType: 'rainfall-means', value: means },
          { responseType: 'rainfall-interpretation', value: rainfallInterpretation.trim() },
          { responseType: 'shape-axis-rationale', value: shapeAxisRationale.trim() },
          { responseType: 'missingness-rationale', value: missingnessRationale.trim() },
          { responseType: 'reproducibility-rationale', value: reproducibilityRationale.trim() },
        ];
        const firstSequence = sequenceRef.current;
        const responseEvents = responseValues.map((response, index) => ({
          ...makeEnvelope(firstSequence + index),
          kind: 'response_submitted' as const,
          responseType: response.responseType,
          value: response.value,
        }));
        const sourceSnapshot = source;
        const sourceSha256 = await sha256Text(sourceSnapshot);
        if (lastExecutedSourceHashRef.current !== sourceSha256) {
          throw new Error('Run the current code draft before saving the practical attempt.');
        }
        const submissionSequence = firstSequence + responseEvents.length;
        const submission = {
          ...makeEnvelope(submissionSequence),
          kind: 'activity_submitted' as const,
          sourceSnapshot,
          sourceSha256,
          responseEventIds: responseEvents.map((event) => event.id),
          assistance: {
            hintsRevealed: hintCountRef.current,
            codeRuns: codeRunCountRef.current,
          },
        };
        await log.appendMany([...responseEvents, submission]);
        sequenceRef.current = submissionSequence + 1;
      });
      setAttemptSaved(true);
      setEvidenceError('');
      try {
        const log = getDefaultActivityEvidenceLog();
        const events = await log.getByAttempt(attemptRef.current.attemptId);
        const replay = replayActivityAttempt(events, attemptRef.current.attemptId);
        setCompetenceSignal(buildPracticalCompetenceSignal(replay));
      } catch {
        // Signal is descriptive only; failure to compute it must not affect the saved attempt.
        setCompetenceSignal(null);
      }
      try {
        const raw = localStorage.getItem(NUMPY_ATTEMPT_META_KEY);
        if (raw) {
          const meta = JSON.parse(raw) as NumpyAttemptMeta;
          if (meta.attemptId === attemptRef.current?.attemptId) {
            localStorage.setItem(NUMPY_ATTEMPT_META_KEY, JSON.stringify({ ...meta, submitted: true }));
          }
        }
      } catch {
        // The append-only evidence is already durable; metadata cache failure
        // must not roll back or duplicate the immutable submission.
      }
    } catch (error) {
      setEvidenceError(error instanceof Error ? error.message : 'Could not save the practical attempt. Retry without closing this page.');
    } finally {
      submissionInFlightRef.current = false;
    }
  };

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        let meta: NumpyAttemptMeta | null = null;
        try {
          const raw = localStorage.getItem(NUMPY_ATTEMPT_META_KEY);
          if (raw) {
            const parsed = JSON.parse(raw) as Partial<NumpyAttemptMeta>;
            if (typeof parsed.attemptId === 'string' && typeof parsed.sessionId === 'string'
                && typeof parsed.submitted === 'boolean') meta = parsed as NumpyAttemptMeta;
          }
        } catch {
          // Invalid local metadata is ignored; the evidence log remains authoritative.
        }
        if (!meta) {
          meta = { attemptId: crypto.randomUUID(), sessionId: crypto.randomUUID(), submitted: false };
          localStorage.setItem(NUMPY_ATTEMPT_META_KEY, JSON.stringify(meta));
        }
        if (!active) return;
        attemptRef.current = meta;
        setAttemptId(meta.attemptId);
        const events = await getDefaultActivityEvidenceLog().getByAttempt(meta.attemptId);
        if (!active) return;
        sequenceRef.current = events.length ? Math.max(...events.map((event) => event.sequence)) + 1 : 0;
        hintCountRef.current = events.filter((event) => event.kind === 'hint_revealed').length;
        const savedCodeRuns = events.filter((event) => event.kind === 'code_executed');
        codeRunCountRef.current = savedCodeRuns.length;
        const latestCodeRun = [...savedCodeRuns].reverse()[0];
        lastExecutedSourceHashRef.current = latestCodeRun?.sourceSha256 ?? null;
        setHasExecuted(false);
        setAttemptSaved(events.some((event) => event.kind === 'activity_submitted'));
        if (events.some((event) => event.kind === 'activity_submitted')) {
          try {
            const replay = replayActivityAttempt(events, meta.attemptId);
            setCompetenceSignal(buildPracticalCompetenceSignal(replay));
          } catch {
            setCompetenceSignal(null);
          }
        }
        if (events.length === 0) {
          const started: ActivityEvidenceEvent = {
            schemaVersion: ACTIVITY_EVIDENCE_SCHEMA_VERSION,
            id: createActivityEvidenceEventId(meta.attemptId, 0),
            sequence: 0,
            attemptId: meta.attemptId,
            sessionId: meta.sessionId,
            activityId: NUMPY_ACTIVITY_ID,
            assessmentId: NUMPY_ASSESSMENT_ID,
            objectiveIds: NUMPY_OBJECTIVE_IDS,
            activityVersion: NUMPY_ACTIVITY_VERSION,
            occurredAt: Date.now(),
            kind: 'activity_started',
          };
          await enqueueEvidence(async () => {
            await getDefaultActivityEvidenceLog().append(started);
            sequenceRef.current = 1;
          });
        }
        let restoredPrediction = '';
        try {
          const rawDraft = localStorage.getItem(NUMPY_RESPONSE_DRAFT_KEY);
          if (rawDraft) {
            const draft = JSON.parse(rawDraft) as Partial<NumpyResponseDraft>;
            if (draft.attemptId === meta.attemptId) {
              if (typeof draft.prediction === 'string') {
                restoredPrediction = draft.prediction;
                predictionRef.current = draft.prediction;
                setPrediction(draft.prediction);
                if (draft.prediction.replace(/[()\\s]/g, '') === '2,2,3') {
                  setPredictionFeedback('Correct: (time, latitude, longitude) = (2, 2, 3).');
                }
              }
              if (typeof draft.revealedHint === 'number') setRevealedHint(Math.max(0, Math.min(2, draft.revealedHint)));
              if (typeof draft.diagnosis === 'string') setDiagnosis(draft.diagnosis);
              if (typeof draft.shapeAxisRationale === 'string') setShapeAxisRationale(draft.shapeAxisRationale);
              if (typeof draft.missingnessRationale === 'string') setMissingnessRationale(draft.missingnessRationale);
              if (typeof draft.reproducibilityRationale === 'string') setReproducibilityRationale(draft.reproducibilityRationale);
              if (typeof draft.rainfallCounts === 'string') setRainfallCounts(draft.rainfallCounts);
              if (typeof draft.rainfallMeans === 'string') setRainfallMeans(draft.rainfallMeans);
              if (typeof draft.rainfallInterpretation === 'string') setRainfallInterpretation(draft.rainfallInterpretation);
            }
          }
        } catch {
          setEvidenceError('A saved written-response draft could not be read. The append-only attempt history is preserved.');
        }
        const latestPrediction = [...events].reverse().find(
          (event): event is Extract<ActivityEvidenceEvent, { kind: 'prediction_submitted' }> => event.kind === 'prediction_submitted',
        );
        setPredictionEvidenceSaved(Boolean(latestPrediction && latestPrediction.response === restoredPrediction));
        setEvidenceReady(true);
      } catch (error) {
        if (active) setEvidenceError(error instanceof Error ? error.message : 'Practical evidence storage is unavailable.');
      }
    })();
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!evidenceReady || !attemptRef.current) return;
    const draft: NumpyResponseDraft = {
      attemptId: attemptRef.current.attemptId,
      prediction,
      revealedHint,
      diagnosis,
      shapeAxisRationale,
      missingnessRationale,
      reproducibilityRationale,
      rainfallCounts,
      rainfallMeans,
      rainfallInterpretation,
    };
    try {
      localStorage.setItem(NUMPY_RESPONSE_DRAFT_KEY, JSON.stringify(draft));
    } catch {
      setEvidenceError('Your written-response draft could not be saved in this browser.');
    }
  }, [evidenceReady, prediction, revealedHint, diagnosis, shapeAxisRationale, missingnessRationale, reproducibilityRationale, rainfallCounts, rainfallMeans, rainfallInterpretation]);

  useEffect(() => {
    if (!evidenceReady || !draftReady) return;
    let active = true;
    void sha256Text(source).then((sourceHash) => {
      if (active) setHasExecuted(lastExecutedSourceHashRef.current === sourceHash);
    }).catch(() => {
      if (active) setHasExecuted(false);
    });
    return () => { active = false; };
  }, [evidenceReady, draftReady, source]);

  useEffect(() => {
    let active = true;
    void loadCgeiLabArtifact(NUMPY_ACTIVITY_ID)
      .then((snapshot) => {
        if (!active) return;
        if (snapshot.artifact) {
          sourceRef.current = snapshot.artifact.source;
          setSource(snapshot.artifact.source);
          revisionRef.current = snapshot.artifact.revision;
        }
        setHasRecovery(snapshot.hasRecovery);
        // A loaded IndexedDB artifact is already persisted; reflect that in
        // the status instead of labeling a restored draft as unsaved starter code.
        setSaveState(snapshot.artifact ? 'saved' : 'idle');
      })
      .catch((error: unknown) => {
        if (!active) return;
        storageAvailableRef.current = false;
        setSaveState(error instanceof CgeiLabArtifactError && error.code === 'idb_unavailable' ? 'unavailable' : 'error');
      })
      .finally(() => {
        if (active) setDraftReady(true);
      });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!draftReady || !dirtyRef.current || !storageAvailableRef.current || conflictRef.current) return;
    setSaveState('saving');
    const timer = window.setTimeout(() => {
      const sourceToSave = source;
      void saveCgeiLabArtifact(NUMPY_ACTIVITY_ID, sourceToSave, revisionRef.current)
        .then((snapshot) => {
          if (!snapshot.artifact) return;
          revisionRef.current = snapshot.artifact.revision;
          setHasRecovery(snapshot.hasRecovery);
          if (sourceRef.current === sourceToSave) dirtyRef.current = false;
          setSaveState('saved');
        })
        .catch((error: unknown) => {
          if (error instanceof CgeiLabArtifactError && error.code === 'conflict') {
            // Preserve the latest text in this tab before presenting any
            // option to replace the editor with another tab's saved revision.
            conflictRef.current = true;
            setConflictSource(sourceRef.current);
            setSaveState('conflict');
          } else {
            setSaveState('error');
          }
        });
    }, 500);
    return () => window.clearTimeout(timer);
  }, [source, draftReady]);

  useEffect(() => {
    return () => {
      generationRef.current += 1;
      runnerRef.current?.dispose();
      runnerRef.current = null;
    };
  }, []);

  const stop = () => {
    generationRef.current += 1;
    lastExecutedSourceHashRef.current = null;
    setHasExecuted(false);
    setRainfallCheckPassed(false);
    runnerRef.current?.dispose();
    runnerRef.current = null;
    setStatus('idle');
    setStderr('');
    setErrorDetails('');
  };

  const run = async () => {
    if (status === 'running') return;
    lastExecutedSourceHashRef.current = null;
    setHasExecuted(false);
    setRainfallCheckPassed(false);
    const runSource = source;
    const runStartedAt = Date.now();
    const generation = ++generationRef.current;
    setStatus('running');
    setStdout('Starting local Python runtime and loading NumPy…');
    setStderr('');
    setErrorDetails('');
    try {
      const runner = runnerRef.current ?? createPythonLabRunner({
        createWorker: createPythonLabWorker,
        timeoutMs: 30_000,
      });
      runnerRef.current = runner;
      const result = await runner.run(source);
      if (generation !== generationRef.current) return;
      setStdout(result.stdout || (result.result ? String(result.result) : '(No output)'));
      setStderr(result.stderr);
      setStatus('complete');
      recordExecutionEvent({
        kind: 'code_executed',
        sourceSha256: await sha256Text(runSource),
        outcome: 'success',
        durationMs: Date.now() - runStartedAt,
        runtimeVersion: 'bundled Pyodide worker; exact runtime version not exposed',
      });
    } catch (error) {
      if (generation !== generationRef.current) return;
      const message = error instanceof Error ? error.message : 'Python execution failed.';
      setStdout('');
      setStderr(message);
      setErrorDetails(error instanceof PythonLabRunnerError && error.traceback ? error.traceback : '');
      // Worker/runtime load failures are app infrastructure problems, not
      // learner mistakes: they show an error but never record execution
      // evidence, so a runtime outage cannot look like failed learning.
      const infrastructureFailure = error instanceof PythonLabRunnerError
        && (error.code === 'WORKER_FAILED' || error.code === 'PROTOCOL_ERROR' || error.code === 'DISPOSED');
      setStatus('error');
      if (!infrastructureFailure) {
        recordExecutionEvent({
          kind: 'code_executed',
          sourceSha256: await sha256Text(runSource),
          outcome: error instanceof PythonLabRunnerError && error.code === 'TIMEOUT' ? 'timeout' : 'error',
          durationMs: Date.now() - runStartedAt,
          runtimeVersion: 'bundled Pyodide worker; exact runtime version not exposed',
        });
      }
      runnerRef.current?.dispose();
      runnerRef.current = null;
    }
  };

  const reset = () => {
    stop();
    sourceRef.current = STARTER_CODE;
    dirtyRef.current = true;
    setSaveState('saving');
    setSource(STARTER_CODE);
    setStdout('');
  };

  const loadLatestSavedDraft = async () => {
    if (!draftReady || !conflictRef.current) return;
    try {
      const snapshot = await loadCgeiLabArtifact(NUMPY_ACTIVITY_ID);
      if (!snapshot.artifact) {
        setSaveState('error');
        return;
      }
      // Keep conflictSource untouched: the learner can still select and copy
      // their stale-tab work after the editor switches to the latest revision.
      revisionRef.current = snapshot.artifact.revision;
      sourceRef.current = snapshot.artifact.source;
      dirtyRef.current = false;
      setSource(snapshot.artifact.source);
      setHasRecovery(snapshot.hasRecovery);
      conflictRef.current = false;
      setSaveState('saved');
    } catch {
      // Do not unlock editing or discard the stale source when storage cannot
      // be read. The learner can retry after resolving the storage problem.
      setSaveState('conflict');
    }
  };

  const recoverPreviousDraft = async () => {
    if (!draftReady || conflictRef.current) return;
    setSaveState('saving');
    try {
      const snapshot = await restorePreviousCgeiLabArtifact(NUMPY_ACTIVITY_ID, revisionRef.current);
      if (!snapshot.artifact) return;
      revisionRef.current = snapshot.artifact.revision;
      sourceRef.current = snapshot.artifact.source;
      dirtyRef.current = false;
      setSource(snapshot.artifact.source);
      setHasRecovery(snapshot.hasRecovery);
      setSaveState('saved');
    } catch (error) {
      if (error instanceof CgeiLabArtifactError && error.code === 'conflict') {
        conflictRef.current = true;
        setSaveState('conflict');
      } else {
        setSaveState('error');
      }
    }
  };

  const checkPrediction = () => {
    setPredictionEvidenceSaved(false);
    const submittedPrediction = prediction.trim() || '(blank)';
    void recordEvent({ kind: 'prediction_submitted', response: submittedPrediction })
      .then(() => setPredictionEvidenceSaved(predictionRef.current.trim() === submittedPrediction))
      .catch((error: unknown) => setEvidenceError(error instanceof Error ? error.message : 'Prediction evidence could not be saved.'));
    persistResponseDraft({ prediction });
    const normalizedShape = prediction.replace(/[()\s]/g, '');
    setPredictionFeedback(normalizedShape === '2,2,3'
      ? 'Correct: (time, latitude, longitude) = (2, 2, 3).'
      : 'Not yet. Count the time steps first, then the latitude and longitude cells.');
  };

  const checkRainfallCalculations = () => {
    const counts = rainfallCounts.split(/[,\s]+/).filter(Boolean).map(Number);
    const means = rainfallMeans.split(/[,\s]+/).filter(Boolean).map(Number);
    const countsMatch = counts.length === 2 && counts[0] === 2 && counts[1] === 3;
    const meansMatch = means.length === 2
      && means.every(Number.isFinite)
      && Math.abs(means[0] - 8) <= 0.01
      && Math.abs(means[1] - (25 / 3)) <= 0.01;
    const passed = countsMatch && meansMatch;
    setRainfallCheckPassed(passed);
    setRainfallFeedback(passed
      ? 'Entered values match: 2 and 3 valid months; means 8.00 mm and 8.33 mm. This checks the reported numbers, not the code method.'
      : 'Not yet. Recheck the mask for both NaN and -9999, then divide each station total by its own valid-observation count.');
  };

  return (
    <Card className="mb-6 border border-brand-200 p-card-pad sm:p-card-pad-lg">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs font-bold uppercase tracking-wide text-brand-800">Guided coding practice · 40 min</p>
          <Heading level={2} className="mt-1 text-lg font-semibold">NumPy field lab</Heading>
          <p className="mt-1 max-w-2xl text-sm text-muted">Work through array dimensions, broadcasting, quality masks, missing values, valid counts and reproducible simulation. Predict what the code should do before you run it.</p>
        </div>
        <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-muted">Objective: arrays and missing data</span>
      </div>

      <div className="mt-4 rounded-lg border border-border bg-brand-50 p-3 text-sm text-muted">
        <p className="font-semibold text-ink">Your scientific checks</p>
        <ol className="mt-2 list-decimal space-y-1 pl-5">
          <li>Explain why the shape is (time, latitude, longitude).</li>
          <li>Justify axis 0 for a time mean; identify why an incompatible broadcast raises ValueError.</li>
          <li>Exclude both NaN and -9999, then interpret each cell’s valid-observation count.</li>
          <li>Explain why the same explicit random seed reproduces the perturbations.</li>
        </ol>
      </div>


      <section className="mt-4 rounded-lg border border-brand-200 bg-white p-3" aria-labelledby="cgei-numpy-prediction-title">
        <h3 id="cgei-numpy-prediction-title" className="text-sm font-semibold text-ink">Predict before running</h3>
        <p className="mt-1 text-sm text-muted">The temperature array contains 2 time steps and a 2 × 3 spatial grid. Predict its full shape before executing the worked example.</p>
        <label htmlFor="cgei-numpy-predicted-shape" className="mt-3 block text-sm font-medium text-ink">Predicted temperature shape</label>
        <input
          id="cgei-numpy-predicted-shape"
          aria-label="Predicted temperature shape"
          value={prediction}
          onChange={(event) => { predictionRef.current = event.target.value; setPrediction(event.target.value); setPredictionFeedback(''); setPredictionEvidenceSaved(false); persistResponseDraft({ prediction: event.target.value }); }}
          placeholder="e.g. (2, 2, 3)"
          className="mt-1 w-full rounded border border-border bg-white px-3 py-2 text-sm text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700"
        />
        <Button type="button" variant="secondary" onClick={checkPrediction} disabled={!evidenceReady || attemptSaved} className="mt-2">Check prediction</Button>
        <p role="status" aria-live="polite" className="mt-2 text-sm text-muted">{predictionFeedback}</p>
      </section>

      <section className="mt-3 rounded-lg border border-brand-100 bg-brand-50 p-3" aria-labelledby="cgei-numpy-hints-title">
        <h3 id="cgei-numpy-hints-title" className="text-sm font-semibold text-ink">Work through the idea with progressive hints</h3>
        <p className="mt-1 text-sm text-muted">Try the prediction and inspect the example first. Reveal one hint at a time only when you need support.</p>
        {revealedHint === 0 ? (
          <Button type="button" variant="secondary" disabled={!evidenceReady || attemptSaved} onClick={() => { setRevealedHint(1); hintCountRef.current = Math.max(hintCountRef.current, 1); persistResponseDraft({ revealedHint: 1 }); recordEvent({ kind: 'hint_revealed', hintId: 'numpy-dimensions-from-right', ordinal: 1 }).catch((error: unknown) => setEvidenceError(error instanceof Error ? error.message : 'Hint evidence could not be saved.')); }} className="mt-2">Show hint 1</Button>
        ) : (
          <>
            <p className="mt-2 rounded bg-white p-2 text-sm text-ink">Compare dimensions from the right.</p>
            {revealedHint === 1 ? (
              <Button type="button" variant="secondary" disabled={!evidenceReady || attemptSaved} onClick={() => { setRevealedHint(2); hintCountRef.current = Math.max(hintCountRef.current, 2); persistResponseDraft({ revealedHint: 2 }); recordEvent({ kind: 'hint_revealed', hintId: 'numpy-time-mean-axis-0', ordinal: 2 }).catch((error: unknown) => setEvidenceError(error instanceof Error ? error.message : 'Hint evidence could not be saved.')); }} className="mt-2">Show hint 2</Button>
            ) : (
              <p className="mt-2 rounded bg-white p-2 text-sm text-ink">For a time mean, reduce over axis 0.</p>
            )}
          </>
        )}
      </section>

      <h3 className="mt-4 text-sm font-semibold text-ink">Study the worked example</h3>
      <label htmlFor="cgei-numpy-python-editor" className="mt-2 block text-sm font-semibold text-ink">Python code</label>
      <textarea
        id="cgei-numpy-python-editor"
        aria-label="Python code editor"
        spellCheck={false}
        autoCapitalize="off"
        autoCorrect="off"
        value={source}
        disabled={!draftReady || saveState === 'conflict' || attemptSaved}
        onChange={(event) => {
          sourceRef.current = event.target.value;
          dirtyRef.current = true;
          setSource(event.target.value);
          lastExecutedSourceHashRef.current = null;
          setHasExecuted(false);
          setRainfallCheckPassed(false);
        }}
        className="mt-2 min-h-[24rem] w-full resize-y rounded-lg border border-slate-300 bg-slate-950 p-4 font-mono text-xs leading-relaxed text-slate-100 shadow-inner focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700"
      />

      <div className="mt-3 flex flex-wrap gap-2">
        <Button type="button" onClick={run} disabled={!evidenceReady || !predictionEvidenceSaved || attemptSaved || status === 'running' || !source.trim() || predictionFeedback !== 'Correct: (time, latitude, longitude) = (2, 2, 3).'}>
          <Play className="mr-2 h-4 w-4" /> Run code
        </Button>
        {status === 'running' ? (
          <Button type="button" variant="secondary" onClick={stop}>
            <Square className="mr-2 h-4 w-4" /> Stop
          </Button>
        ) : null}
        <Button type="button" variant="secondary" onClick={reset} disabled={saveState === 'conflict'}>
          <RotateCcw className="mr-2 h-4 w-4" /> Reset code
        </Button>
      </div>

      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
        <span role="status" aria-live="polite" className="text-xs text-muted">
          {saveState === 'loading' ? 'Loading saved draft…'
            : saveState === 'saving' ? 'Saving draft…'
              : saveState === 'saved' ? 'Saved on this device'
                : saveState === 'conflict' ? 'Draft changed in another tab'
                  : saveState === 'unavailable' ? 'Local saving unavailable in this browser'
                    : saveState === 'error' ? 'Could not save local draft'
                      : 'Unsaved starter code'}
        </span>
        {hasRecovery && (
          <Button type="button" variant="secondary" onClick={recoverPreviousDraft} disabled={!draftReady || saveState === 'saving' || saveState === 'conflict'}>
            Recover previous draft
          </Button>
        )}
      </div>
      {conflictSource !== null && (
        <section className="mt-3 rounded-lg border border-warning-100 bg-warning-50 p-3" aria-labelledby="cgei-numpy-conflict-title">
          <h3 id="cgei-numpy-conflict-title" className="text-sm font-semibold text-ink">Your unsaved code from this tab is preserved</h3>
          <p className="mt-1 text-xs leading-relaxed text-warning-700">{saveState === 'conflict' ? 'Another tab saved a newer draft first. Your edits below have not been saved. Copy them somewhere safe before closing this tab. Loading the latest draft will replace the editor, but this read-only copy will remain available until you leave this page.' : 'The editor now contains the latest saved draft. Your earlier unsaved code remains below so you can copy it before leaving this page.'}</p>
          <label htmlFor="cgei-numpy-conflict-source" className="mt-2 block text-xs font-semibold text-ink">Unsaved code from this tab</label>
          <textarea
            id="cgei-numpy-conflict-source"
            aria-label="Unsaved code from this tab"
            readOnly
            value={conflictSource}
            rows={8}
            className="mt-1 w-full resize-y rounded border border-warning-500 bg-white p-3 font-mono text-xs text-ink"
          />
          {saveState === 'conflict' && (
            <Button type="button" variant="secondary" onClick={loadLatestSavedDraft} className="mt-2">
              Load latest saved draft
            </Button>
          )}
        </section>
      )}

      <section className="mt-4 rounded-lg border border-border bg-white p-3" aria-labelledby="cgei-numpy-diagnosis-title">
        <h3 id="cgei-numpy-diagnosis-title" className="text-sm font-semibold text-ink">Diagnose the broadcasting error</h3>
        <p className="mt-1 text-sm text-muted">The worked example tries to add arrays shaped (2, 3) and (4,). Explain which dimensions are compared and why the operation cannot be broadcast.</p>
        <label htmlFor="cgei-numpy-diagnosis-response" className="mt-3 block text-sm font-medium text-ink">Explain why the arrays cannot broadcast</label>
        <textarea
          id="cgei-numpy-diagnosis-response"
          aria-label="Explain why the arrays cannot broadcast"
          disabled={attemptSaved}
          value={diagnosis}
          onChange={(event) => { setDiagnosis(event.target.value); persistResponseDraft({ diagnosis: event.target.value }); }}
          rows={3}
          className="mt-1 w-full resize-y rounded border border-border bg-white p-3 text-sm text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700"
        />
      </section>

      <section className="mt-3 rounded-lg border border-border bg-white p-3" aria-labelledby="cgei-numpy-reasoning-title">
        <h3 id="cgei-numpy-reasoning-title" className="text-sm font-semibold text-ink">Explain your scientific checks</h3>
        <p className="mt-1 text-sm text-muted">These short explanations preserve the reasoning behind your code and results. They are recorded as written evidence, not automatically graded.</p>
        <label htmlFor="cgei-numpy-shape-axis-rationale" className="mt-3 block text-sm font-medium text-ink">Shape and time-axis reasoning</label>
        <textarea
          id="cgei-numpy-shape-axis-rationale"
          aria-label="Shape and time-axis reasoning"
          disabled={attemptSaved}
          value={shapeAxisRationale}
          onChange={(event) => { setShapeAxisRationale(event.target.value); persistResponseDraft({ shapeAxisRationale: event.target.value }); }}
          placeholder="Name the time, latitude and longitude axes; explain why axis 0 is time."
          rows={2}
          className="mt-1 w-full resize-y rounded border border-border bg-white p-3 text-sm text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700"
        />
        <label htmlFor="cgei-numpy-missingness-rationale" className="mt-3 block text-sm font-medium text-ink">Missing-value and denominator reasoning</label>
        <textarea
          id="cgei-numpy-missingness-rationale"
          aria-label="Missing-value and denominator reasoning"
          disabled={attemptSaved}
          value={missingnessRationale}
          onChange={(event) => { setMissingnessRationale(event.target.value); persistResponseDraft({ missingnessRationale: event.target.value }); }}
          placeholder="Explain why NaN and -9999 are excluded, why zero rainfall is valid, and how each valid count determines its mean denominator."
          rows={3}
          className="mt-1 w-full resize-y rounded border border-border bg-white p-3 text-sm text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700"
        />
        <label htmlFor="cgei-numpy-reproducibility-rationale" className="mt-3 block text-sm font-medium text-ink">Seeded reproducibility reasoning</label>
        <textarea
          id="cgei-numpy-reproducibility-rationale"
          aria-label="Seeded reproducibility reasoning"
          disabled={attemptSaved}
          value={reproducibilityRationale}
          onChange={(event) => { setReproducibilityRationale(event.target.value); persistResponseDraft({ reproducibilityRationale: event.target.value }); }}
          placeholder="Explain what the same seed demonstrates and why it does not establish scientific validity."
          rows={2}
          className="mt-1 w-full resize-y rounded border border-border bg-white p-3 text-sm text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700"
        />
      </section>

      <section className="mt-3 rounded-lg border border-brand-200 bg-white p-3" aria-labelledby="cgei-numpy-transfer-title">
        <h3 id="cgei-numpy-transfer-title" className="text-sm font-semibold text-ink">Independent transfer: rainfall</h3>
        <p className="mt-1 text-sm text-muted">Apply the same scientific reasoning to monthly rainfall at two stations. This task has a different shape and missingness pattern from the worked example. First write and run your own NumPy solution in the editor above; then use these fields to check your numerical results.</p>
        <label htmlFor="cgei-numpy-rainfall-counts" className="mt-3 block text-sm font-medium text-ink">Rainfall valid counts by station</label>
        <textarea
          id="cgei-numpy-rainfall-counts"
          aria-label="Rainfall valid counts by station"
          disabled={attemptSaved}
          value={rainfallCounts}
          onChange={(event) => { setRainfallCounts(event.target.value); setRainfallFeedback(''); setRainfallCheckPassed(false); persistResponseDraft({ rainfallCounts: event.target.value }); }}
          placeholder="Two counts, e.g. 2, 3"
          rows={1}
          className="mt-1 w-full resize-y rounded border border-border bg-white p-2 text-sm text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700"
        />
        <label htmlFor="cgei-numpy-rainfall-means" className="mt-3 block text-sm font-medium text-ink">Rainfall means by station in millimetres</label>
        <textarea
          id="cgei-numpy-rainfall-means"
          aria-label="Rainfall means by station in millimetres"
          disabled={attemptSaved}
          value={rainfallMeans}
          onChange={(event) => { setRainfallMeans(event.target.value); setRainfallFeedback(''); setRainfallCheckPassed(false); persistResponseDraft({ rainfallMeans: event.target.value }); }}
          placeholder="Two means, e.g. 8, 8.33"
          rows={1}
          className="mt-1 w-full resize-y rounded border border-border bg-white p-2 text-sm text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700"
        />
        <Button type="button" variant="secondary" onClick={checkRainfallCalculations} className="mt-2">Check rainfall calculations</Button>
        <p role="status" aria-live="polite" className="mt-2 text-sm text-muted">{rainfallFeedback}</p>
        <label htmlFor="cgei-numpy-rainfall-interpretation" className="mt-3 block text-sm font-medium text-ink">Rainfall interpretation and limitation</label>
        <textarea
          id="cgei-numpy-rainfall-interpretation"
          aria-label="Rainfall interpretation and limitation"
          disabled={attemptSaved}
          value={rainfallInterpretation}
          onChange={(event) => { setRainfallInterpretation(event.target.value); persistResponseDraft({ rainfallInterpretation: event.target.value }); }}
          placeholder="Explain the denominator at each station and one limitation of this short record."
          rows={3}
          className="mt-1 w-full resize-y rounded border border-border bg-white p-3 text-sm text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700"
        />
        <p className="mt-2 text-xs leading-relaxed text-muted">The check compares your entered numbers with expected results; it does not inspect your Python code or verify its method. Written scientific reasoning is not automatically graded and does not update mastery or certify proficiency. Unsubmitted response drafts are saved on this device; submitted responses become immutable practical evidence.</p>
      </section>

      <section className="mt-3 rounded-lg border border-brand-200 bg-white p-3" aria-labelledby="cgei-numpy-evidence-title">
        <h3 id="cgei-numpy-evidence-title" className="text-sm font-semibold text-ink">Save your practical attempt</h3>
        <p className="mt-1 text-xs leading-relaxed text-muted">Saving records the code snapshot, prediction, hints, execution provenance and seven written responses as a local append-only attempt. It does not assign a score or update mastery. You can reload this page and continue an unfinished attempt on this device.</p>
        <Button type="button" onClick={savePracticalAttempt} disabled={!evidenceReady || attemptSaved || !attemptId || !prediction.trim() || predictionFeedback !== 'Correct: (time, latitude, longitude) = (2, 2, 3).' || !predictionEvidenceSaved || !hasExecuted || !rainfallCheckPassed} className="mt-3">
          {attemptSaved ? 'Practical attempt saved' : 'Save practical attempt'}
        </Button>
        <p role="status" aria-live="polite" className="mt-2 text-xs text-muted">{!evidenceReady ? 'Preparing local attempt evidence…' : attemptSaved ? 'Attempt saved on this device.' : evidenceError || 'Attempt is not yet submitted.'}</p>
        {competenceSignal && (
          <section className="mt-3 rounded-lg border border-border bg-slate-50 p-3" aria-labelledby="cgei-numpy-signal-title">
            <h4 id="cgei-numpy-signal-title" className="text-xs font-semibold text-ink">Practical evidence summary</h4>
            <p className="mt-1 text-xs leading-relaxed text-muted">{competenceSignal.summary}</p>
            <p className="mt-1 text-xs text-muted">Assistance: {competenceSignal.assistanceLevel}. Successful runs: {competenceSignal.successfulRunCount}. Hints revealed: {competenceSignal.hintsRevealed}. This summary does not assign a score or update mastery.</p>
          </section>
        )}
      </section>
      <p className="mt-2 text-xs leading-relaxed text-muted">Your Python draft and practical evidence are saved locally on this device. They are not part of your account cloud backup and do not sync to other devices. Execution output is not saved.</p>

      <div className="mt-4 rounded-lg border border-slate-300 bg-slate-950 p-3 text-slate-100" role="region" aria-label="Python output" aria-live="off">
        <div className="flex items-center justify-between gap-2 border-b border-slate-700 pb-2">
          <span className="text-xs font-semibold uppercase tracking-wide text-white">Output</span>
          <span role="status" aria-live="polite" className="text-xs text-white">
            {status === 'running' ? 'Running Python…' : status === 'complete' ? 'Execution complete' : status === 'error' ? 'Execution failed' : 'Ready'}
          </span>
        </div>
        <pre className="min-h-20 whitespace-pre-wrap break-words pt-3 font-mono text-xs">{stdout || 'Run your code to see results here.'}</pre>
        {stderr ? <pre className="mt-2 whitespace-pre-wrap break-words border-t border-slate-700 pt-2 font-mono text-xs text-danger-100">{stderr}</pre> : null}
        {errorDetails ? <details className="mt-2"><summary className="cursor-pointer text-xs text-white">Technical traceback</summary><pre className="mt-2 whitespace-pre-wrap break-words text-xs text-white">{errorDetails}</pre></details> : null}
      </div>

      <p className="mt-3 text-xs leading-relaxed text-muted">Runs locally in a browser worker using the bundled Python/NumPy runtime. A worker keeps the interface responsive; it is <strong>not a secure sandbox</strong>. Do not run code you do not trust. Browser memory limits are not a hard resource quota.</p>
    </Card>
  );
}
