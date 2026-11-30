import { createPythonLabRunner } from '../../src/lib/cgei-python-runner';
import { createPythonLabWorker } from '../../src/lib/cgei-python-worker';

const resultElement = document.querySelector<HTMLOutputElement>('#result');
const errorElement = document.querySelector<HTMLElement>('#error');
const runner = createPythonLabRunner({
  createWorker: createPythonLabWorker,
  timeoutMs: 30_000,
});

void runner.run([
  'import numpy as np',
  'values = np.array([1.0, 2.0, 3.0])',
  'print(values.mean())',
].join('\n')).then((result) => {
  if (!resultElement) throw new Error('Python worker smoke result element is missing.');
  resultElement.textContent = result.stdout.trim();
  document.body.dataset.status = 'success';
}).catch((error: unknown) => {
  if (errorElement) {
    errorElement.textContent = error instanceof Error ? error.message : String(error);
  }
  document.body.dataset.status = 'failure';
}).finally(() => {
  runner.dispose();
});
