type PythonLabRunRequest = {
  type: 'run';
  requestId: number;
  source: string;
};

type PyodideRuntime = {
  loadPackage: (name: string) => Promise<unknown>;
  runPythonAsync: (source: string) => Promise<unknown>;
  setStdout: (options: { batched: (chunk: string) => void }) => void;
  setStderr: (options: { batched: (chunk: string) => void }) => void;
};

type WorkerScope = typeof globalThis & {
  postMessage: (message: unknown) => void;
  addEventListener: (type: 'message', listener: (event: MessageEvent<PythonLabRunRequest>) => void) => void;
  location: Location;
};

const scope = globalThis as WorkerScope;
const PYODIDE_INDEX_URL = new URL('/python-lab/pyodide/314.0.8/', scope.location.origin).href;
const MAX_SOURCE_CHARS = 50_000;
const MAX_OUTPUT_CHARS = 24_000;
const MAX_RESULT_CHARS = 4_000;

let runtimePromise: Promise<PyodideRuntime> | null = null;
let executionQueue: Promise<void> = Promise.resolve();

function getRuntime(): Promise<PyodideRuntime> {
  if (!runtimePromise) {
    runtimePromise = (async () => {
      const runtimeModuleUrl = new URL('pyodide.mjs', PYODIDE_INDEX_URL).href;
      const { loadPyodide } = await import(/* @vite-ignore */ runtimeModuleUrl);
      const runtime = await loadPyodide({ indexURL: PYODIDE_INDEX_URL }) as PyodideRuntime;
      await runtime.loadPackage('numpy');

      // The runtime and NumPy wheels are already local. Remove ambient network
      // entry points before learner code executes. This is defense in depth,
      // not a security sandbox: Python can still access exposed browser APIs.
      for (const name of ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'importScripts']) {
        try {
          Object.defineProperty(scope, name, {
            configurable: false,
            enumerable: false,
            value: undefined,
            writable: false,
          });
        } catch {
          // A host may expose a non-configurable property; execution remains
          // explicitly documented as untrusted-code execution, not sandboxing.
        }
      }
      return runtime;
    })().catch((error) => {
      runtimePromise = null;
      throw error;
    });
  }
  return runtimePromise;
}

function sendError(requestId: number, error: unknown): void {
  const value = error instanceof Error ? error : new Error(String(error));
  scope.postMessage({
    type: 'error',
    requestId,
    name: value.name || 'PythonError',
    message: value.message || 'Python execution failed.',
    traceback: value.stack || '',
  });
}

async function execute(request: PythonLabRunRequest): Promise<void> {
  if (!request || request.type !== 'run' || !Number.isSafeInteger(request.requestId)) return;
  if (typeof request.source !== 'string') {
    sendError(request.requestId, new TypeError('Python source must be a string.'));
    return;
  }
  if (request.source.length > MAX_SOURCE_CHARS) {
    sendError(request.requestId, new RangeError(`Python source exceeds the ${MAX_SOURCE_CHARS} character limit.`));
    return;
  }

  try {
    const runtime = await getRuntime();
    let stdout = '';
    let stderr = '';
    let remaining = MAX_OUTPUT_CHARS;
    let truncated = false;

    const append = (target: 'stdout' | 'stderr', chunk: string) => {
      if (remaining <= 0) {
        truncated = true;
        return;
      }
      const piece = chunk.slice(0, remaining);
      remaining -= piece.length;
      if (target === 'stdout') stdout += piece;
      else stderr += piece;
      if (piece.length < chunk.length) truncated = true;
    };

    runtime.setStdout({ batched: (chunk) => append('stdout', chunk) });
    runtime.setStderr({ batched: (chunk) => append('stderr', chunk) });

    const value = await runtime.runPythonAsync(request.source);
    let result: string | null = null;
    if (value !== undefined && value !== null) {
      result = String(value).slice(0, MAX_RESULT_CHARS);
      if (typeof value === 'object' && value !== null && 'destroy' in value) {
        const destroy = (value as { destroy?: unknown }).destroy;
        if (typeof destroy === 'function') destroy.call(value);
      }
    }

    if (truncated) stdout += '\n[output truncated]';
    scope.postMessage({
      type: 'result',
      requestId: request.requestId,
      stdout,
      stderr,
      result,
    });
  } catch (error) {
    sendError(request.requestId, error);
  }
}

scope.addEventListener('message', (event) => {
  const request = event.data;
  executionQueue = executionQueue
    .then(() => execute(request))
    .catch((error) => {
      if (request && Number.isSafeInteger(request.requestId)) sendError(request.requestId, error);
    });
});
