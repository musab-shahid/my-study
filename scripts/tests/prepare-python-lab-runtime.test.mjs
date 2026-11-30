import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getPackageClosure,
  PACKAGE_BASE_URL,
  resolvePackageUrl,
} from '../prepare-python-lab-runtime.mjs';

test('resolves the NumPy wheel dependency closure in dependency-first order', () => {
  const lockfile = {
    packages: {
      numpy: { name: 'numpy', version: '2.4.1', depends: ['libopenblas'] },
      libopenblas: { name: 'libopenblas', version: '0.3.30', depends: [] },
    },
  };

  assert.deepEqual(
    getPackageClosure(lockfile).map((entry) => entry.name),
    ['libopenblas', 'numpy'],
  );
});

test('deduplicates shared dependencies in a package closure', () => {
  const lockfile = {
    packages: {
      numpy: { name: 'numpy', depends: ['shared'] },
      scipy: { name: 'scipy', depends: ['shared'] },
      shared: { name: 'shared', depends: [] },
    },
  };

  assert.deepEqual(
    getPackageClosure(lockfile, ['numpy', 'scipy']).map((entry) => entry.name),
    ['shared', 'numpy', 'scipy'],
  );
});

test('rejects missing and cyclic package dependencies', () => {
  assert.throws(
    () => getPackageClosure({ packages: { numpy: { name: 'numpy', depends: ['missing'] } } }),
    /missing from lockfile/,
  );
  assert.throws(
    () => getPackageClosure({
      packages: {
        numpy: { name: 'numpy', depends: ['other'] },
        other: { name: 'other', depends: ['numpy'] },
      },
    }),
    /Circular/,
  );
});

test('resolves wheel paths only within the version-pinned Pyodide package base', () => {
  assert.equal(
    resolvePackageUrl('numpy.whl').href,
    new URL('numpy.whl', PACKAGE_BASE_URL).href,
  );
  assert.throws(() => resolvePackageUrl('../outside.whl'), /unsafe path segment/);
  assert.throws(() => resolvePackageUrl('/outside.whl'), /relative path/);
});
