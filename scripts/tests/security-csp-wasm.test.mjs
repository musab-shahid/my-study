import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildCsp } from '../security-headers.mjs';

test('CSP permits WebAssembly compilation without enabling JavaScript eval', () => {
  const csp = buildCsp();
  const scriptSrc = csp.split(';').map((part) => part.trim())
    .find((part) => part.startsWith('script-src '));

  assert.ok(scriptSrc, 'script-src directive must exist');
  assert.match(scriptSrc, /(?:^|\\s)'wasm-unsafe-eval'(?:\\s|$)/,
    'Pyodide requires the narrowly scoped wasm-unsafe-eval source');
  assert.doesNotMatch(scriptSrc, /(?:^|\\s)'unsafe-eval'(?:\\s|$)/,
    'general JavaScript eval must remain prohibited');

  const viteConfig = readFileSync(new URL('../../vite.config.ts', import.meta.url), 'utf8');
  assert.match(viteConfig, /script-src[^\\n]*'wasm-unsafe-eval'/,
    'Vite preview CSP must match the deployment CSP');
});
