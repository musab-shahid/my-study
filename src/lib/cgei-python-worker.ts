import type { PythonLabWorker } from './cgei-python-runner';

export function createPythonLabWorker(): PythonLabWorker {
  if (typeof Worker === 'undefined') {
    throw new Error('Web Workers are required to run the Python lab.');
  }

  return new Worker(
    new URL('./cgei-python-worker-runtime.ts', import.meta.url),
    {
      type: 'module',
      name: 'my-study-python-lab',
    },
  ) as unknown as PythonLabWorker;
}
