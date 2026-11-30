import assert from 'node:assert/strict';
import test from 'node:test';
import { createPythonLabWorker } from '../cgei-python-worker';

class FakeWorker {
  static instances: Array<{ url: URL; options: WorkerOptions }> = [];

  constructor(url: URL, options: WorkerOptions) {
    FakeWorker.instances.push({ url, options });
  }
}

test('creates a local same-origin module worker for the local Python runtime', () => {
  FakeWorker.instances = [];
  const originalWorker = globalThis.Worker;
  globalThis.Worker = FakeWorker as unknown as typeof Worker;

  try {
    createPythonLabWorker();

    assert.equal(FakeWorker.instances.length, 1);
    const [{ url, options }] = FakeWorker.instances;
    assert.equal(
      url.href,
      new URL('../cgei-python-worker-runtime.ts', import.meta.url).href,
    );
    assert.equal(options.type, 'module');
    assert.equal(options.name, 'my-study-python-lab');
  } finally {
    globalThis.Worker = originalWorker;
  }
});

test('fails explicitly when the browser Worker API is unavailable', () => {
  const originalWorker = globalThis.Worker;
  Object.defineProperty(globalThis, 'Worker', {
    configurable: true,
    value: undefined,
  });

  try {
    assert.throws(
      () => createPythonLabWorker(),
      /Web Workers are required to run the Python lab/,
    );
  } finally {
    Object.defineProperty(globalThis, 'Worker', {
      configurable: true,
      writable: true,
      value: originalWorker,
    });
  }
});
