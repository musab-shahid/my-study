export type PythonLabRunnerErrorCode =
  | 'PYTHON_ERROR' | 'TIMEOUT' | 'WORKER_FAILED' | 'PROTOCOL_ERROR' | 'DISPOSED';

export class PythonLabRunnerError extends Error {
  readonly code: PythonLabRunnerErrorCode;
  readonly traceback?: string;

  constructor(message: string, code: PythonLabRunnerErrorCode, options: { name?: string; traceback?: string } = {}) {
    super(message);
    this.name = options.name ?? 'PythonLabRunnerError';
    this.code = code;
    this.traceback = options.traceback;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export interface PythonLabWorker {
  onmessage: ((event: MessageEvent<unknown>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  postMessage(message: unknown): void;
  terminate(): void;
}

type PythonLabWorkerResponse =
  | { type: 'result'; requestId: number; stdout: string; stderr: string; result: unknown }
  | { type: 'error'; requestId: number; name?: string; message: string; traceback?: string };

type PendingExecution = {
  resolve: (value: PythonLabExecutionResult) => void;
  reject: (reason: PythonLabRunnerError) => void;
  timeout: ReturnType<typeof setTimeout>;
};

export type PythonLabExecutionResult = { stdout: string; stderr: string; result: unknown };

export interface PythonLabRunner {
  run(source: string): Promise<PythonLabExecutionResult>;
  dispose(): void;
}

export interface PythonLabRunnerOptions {
  createWorker: () => PythonLabWorker;
  timeoutMs?: number;
}

/** Worker execution isolates UI responsiveness; it is not a security sandbox. */
export function createPythonLabRunner({
  createWorker,
  timeoutMs = 10_000,
}: PythonLabRunnerOptions): PythonLabRunner {
  let worker: PythonLabWorker | null = null;
  let disposed = false;
  let nextRequestId = 1;
  const pending = new Map<number, PendingExecution>();

  const clearPending = (requestId: number): PendingExecution | undefined => {
    const entry = pending.get(requestId);
    if (!entry) return undefined;
    clearTimeout(entry.timeout);
    pending.delete(requestId);
    return entry;
  };

  const rejectAll = (error: PythonLabRunnerError): void => {
    for (const [requestId] of pending) clearPending(requestId)?.reject(error);
  };

  const stopWorker = (): void => {
    const current = worker;
    worker = null;
    if (!current) return;
    current.onmessage = null;
    current.onerror = null;
    current.terminate();
  };

  const failWorker = (error: PythonLabRunnerError): void => {
    stopWorker();
    rejectAll(error);
  };

  const ensureWorker = (): PythonLabWorker => {
    if (disposed) throw new PythonLabRunnerError('The Python lab runner has been disposed.', 'DISPOSED');
    if (worker) return worker;
    const created = createWorker();
    worker = created;
    created.onmessage = (event: MessageEvent<unknown>) => {
      const response = event.data as Partial<PythonLabWorkerResponse> | null;
      if (!response || typeof response.requestId !== 'number') return;
      const entry = clearPending(response.requestId);
      if (!entry) return;
      if (response.type === 'result') {
        entry.resolve({
          stdout: typeof response.stdout === 'string' ? response.stdout : '',
          stderr: typeof response.stderr === 'string' ? response.stderr : '',
          result: response.result ?? null,
        });
      } else if (response.type === 'error') {
        entry.reject(new PythonLabRunnerError(
          typeof response.message === 'string' ? response.message : 'Python execution failed.',
          'PYTHON_ERROR',
          {
            name: typeof response.name === 'string' ? response.name : 'PythonError',
            traceback: typeof response.traceback === 'string' ? response.traceback : undefined,
          },
        ));
      } else {
        entry.reject(new PythonLabRunnerError('The Python worker returned an unsupported response.', 'PROTOCOL_ERROR'));
      }
    };
    created.onerror = (event: ErrorEvent) => failWorker(new PythonLabRunnerError(
      event.message || 'The Python worker failed unexpectedly.',
      'WORKER_FAILED',
    ));
    return created;
  };

  return {
    run(source: string): Promise<PythonLabExecutionResult> {
      if (disposed) throw new PythonLabRunnerError('The Python lab runner has been disposed.', 'DISPOSED');
      if (typeof source !== 'string') {
        return Promise.reject(new PythonLabRunnerError('Python source must be a string.', 'PROTOCOL_ERROR'));
      }
      let activeWorker: PythonLabWorker;
      try { activeWorker = ensureWorker(); }
      catch (error) { return Promise.reject(error); }

      const requestId = nextRequestId++;
      return new Promise<PythonLabExecutionResult>((resolve, reject) => {
        const timeout = setTimeout(() => {
          const timedOut = clearPending(requestId);
          if (!timedOut) return;
          const error = new PythonLabRunnerError(
            `Python execution exceeded the ${timeoutMs} ms time limit.`,
            'TIMEOUT',
          );
          stopWorker();
          rejectAll(error);
          timedOut.reject(error);
        }, timeoutMs);
        pending.set(requestId, { resolve, reject, timeout });
        try {
          activeWorker.postMessage({ type: 'run', requestId, source });
        } catch (error) {
          clearPending(requestId)?.reject(new PythonLabRunnerError(
            error instanceof Error ? error.message : 'Could not send code to the Python worker.',
            'WORKER_FAILED',
          ));
          failWorker(new PythonLabRunnerError('Could not communicate with the Python worker.', 'WORKER_FAILED'));
        }
      });
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      stopWorker();
      rejectAll(new PythonLabRunnerError('The Python lab runner has been disposed.', 'DISPOSED'));
    },
  };
}
