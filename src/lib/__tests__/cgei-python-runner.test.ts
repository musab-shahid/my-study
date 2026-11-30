import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createPythonLabRunner,
  PythonLabRunnerError,
  type PythonLabWorker,
} from '../cgei-python-runner';

class FakeWorker implements PythonLabWorker {
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  messages: unknown[] = [];
  terminated = false;

  postMessage(message: unknown) { this.messages.push(message); }
  terminate() { this.terminated = true; }
  respond(data: unknown) { this.onmessage?.({ data } as MessageEvent); }
  fail(message: string) { this.onerror?.({ message } as ErrorEvent); }
}

test('creates the worker lazily and resolves a correlated execution result', async () => {
  const worker = new FakeWorker();
  let factoryCalls = 0;
  const runner = createPythonLabRunner({
    createWorker: () => { factoryCalls += 1; return worker; },
    timeoutMs: 500,
  });
  assert.equal(factoryCalls, 0);
  const pending = runner.run('print(2 + 2)');
  assert.equal(factoryCalls, 1);
  assert.deepEqual(worker.messages, [
    { type: 'run', requestId: 1, source: 'print(2 + 2)' },
  ]);
  worker.respond({ type: 'result', requestId: 1, stdout: '4\\n', stderr: '', result: null });
  assert.deepEqual(await pending, { stdout: '4\\n', stderr: '', result: null });
  runner.dispose();
  assert.equal(worker.terminated, true);
});

test('rejects a Python execution error without treating it as a successful result', async () => {
  const worker = new FakeWorker();
  const runner = createPythonLabRunner({ createWorker: () => worker, timeoutMs: 500 });
  const pending = runner.run('raise ValueError("bad input")');
  worker.respond({
    type: 'error', requestId: 1, name: 'ValueError', message: 'bad input',
    traceback: 'Traceback (most recent call last): ...',
  });
  await assert.rejects(pending, (error: unknown) => {
    assert.ok(error instanceof PythonLabRunnerError);
    assert.equal(error.name, 'ValueError');
    assert.match(error.message, /bad input/);
    assert.match(error.traceback ?? '', /Traceback/);
    return true;
  });
  runner.dispose();
});

test('times out, terminates the unresponsive worker, and rejects the run', async () => {
  const worker = new FakeWorker();
  const runner = createPythonLabRunner({ createWorker: () => worker, timeoutMs: 10 });
  await assert.rejects(
    runner.run('while True: pass'),
    (error: unknown) => error instanceof PythonLabRunnerError && error.code === 'TIMEOUT',
  );
  assert.equal(worker.terminated, true);
  runner.dispose();
});

test('worker runtime failures reject the active request', async () => {
  const worker = new FakeWorker();
  const runner = createPythonLabRunner({ createWorker: () => worker, timeoutMs: 500 });
  const pending = runner.run('print("hello")');
  worker.fail('worker crashed');
  await assert.rejects(
    pending,
    (error: unknown) => error instanceof PythonLabRunnerError && /worker crashed/.test(error.message),
  );
  assert.equal(worker.terminated, true);
  runner.dispose();
});

test('dispose is idempotent and rejects an outstanding execution', async () => {
  const worker = new FakeWorker();
  const runner = createPythonLabRunner({ createWorker: () => worker, timeoutMs: 500 });
  const pending = runner.run('print("pending")');
  runner.dispose();
  runner.dispose();
  await assert.rejects(
    pending,
    (error: unknown) => error instanceof PythonLabRunnerError && error.code === 'DISPOSED',
  );
  assert.equal(worker.terminated, true);
  assert.throws(() => runner.run('print("after dispose")'), PythonLabRunnerError);
});
