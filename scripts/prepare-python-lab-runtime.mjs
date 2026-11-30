#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const PYODIDE_VERSION = '314.0.8';
export const CORE_ARCHIVE_SHA256 = 'ff3e5f9d9bc8e98ff30b99515535fc24d375994f47a978c61975d653e162ca37';
export const CORE_ARCHIVE_URL = `https://github.com/pyodide/pyodide/releases/download/${PYODIDE_VERSION}/pyodide-core-${PYODIDE_VERSION}.tar.bz2`;
export const PACKAGE_BASE_URL = `https://cdn.jsdelivr.net/pyodide/v${PYODIDE_VERSION}/full/`;
export const RUNTIME_DIRECTORY = resolve('public/python-lab/pyodide', PYODIDE_VERSION);
const CORE_FILES = ['pyodide.asm.mjs', 'pyodide.asm.wasm', 'pyodide.mjs', 'python_stdlib.zip', 'pyodide-lock.json'];

export function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

export function getPackageClosure(lockfile, roots = ['numpy']) {
  if (!lockfile || !lockfile.packages || typeof lockfile.packages !== 'object') {
    throw new Error('Pyodide lockfile has no packages map.');
  }
  const packages = lockfile.packages;
  const resolveEntry = (name) => {
    if (packages[name]) return packages[name];
    const found = Object.values(packages).find((entry) =>
      String(entry.name ?? '').toLowerCase() === name.toLowerCase()
    );
    if (!found) throw new Error(`Pyodide package dependency is missing from lockfile: ${name}`);
    return found;
  };

  const visited = new Set();
  const active = new Set();
  const ordered = [];
  const visit = (name) => {
    const entry = resolveEntry(name);
    const key = String(entry.name ?? name).toLowerCase();
    if (visited.has(key)) return;
    if (active.has(key)) throw new Error(`Circular Pyodide package dependency: ${name}`);
    active.add(key);
    for (const dependency of entry.depends ?? []) visit(dependency);
    active.delete(key);
    visited.add(key);
    ordered.push(entry);
  };
  for (const root of roots) visit(root);
  return ordered;
}

export function resolvePackageUrl(fileName, baseUrl = PACKAGE_BASE_URL) {
  if (typeof fileName !== 'string' || !fileName || fileName.startsWith('/')) {
    throw new Error('Pyodide package file name must be a relative path.');
  }
  const normalized = fileName.replaceAll('\\', '/');
  if (normalized.split('/').some((part) => part === '..' || part === '.')) {
    throw new Error('Pyodide package file name contains an unsafe path segment.');
  }
  const url = new URL(normalized, baseUrl);
  const base = new URL(baseUrl);
  if (url.origin !== base.origin || !url.pathname.startsWith(base.pathname)) {
    throw new Error('Pyodide package URL escaped the pinned package base.');
  }
  return url;
}

async function downloadVerified(url, expectedSha256, destination) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Could not download pinned runtime asset (${response.status}): ${url}`);
  const buffer = Buffer.from(await response.arrayBuffer());
  const actual = sha256(buffer);
  if (actual !== expectedSha256) {
    throw new Error(`SHA-256 mismatch for ${url}: expected ${expectedSha256}, received ${actual}`);
  }
  await mkdir(dirname(destination), { recursive: true });
  await writeFile(destination, buffer);
  return { file: basename(destination), sha256: actual, size: buffer.byteLength };
}

async function findFile(root, fileName) {
  for (const entry of await readdir(root, { withFileTypes: true })) {
    const fullPath = join(root, entry.name);
    if (entry.isDirectory()) {
      const found = await findFile(fullPath, fileName);
      if (found) return found;
    } else if (entry.name === fileName) {
      return fullPath;
    }
  }
  return null;
}

async function isCurrentRuntime(target) {
  try {
    const manifest = JSON.parse(await readFile(join(target, 'runtime-manifest.json'), 'utf8'));
    if (manifest.version !== PYODIDE_VERSION || manifest.coreArchiveSha256 !== CORE_ARCHIVE_SHA256) return false;
    for (const asset of manifest.assets) {
      const bytes = await readFile(join(target, asset.path));
      if (sha256(bytes) !== asset.sha256) return false;
    }
    return true;
  } catch {
    return false;
  }
}

async function downloadPool(items, limit, worker) {
  let index = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (index < items.length) {
      const current = items[index++];
      await worker(current);
    }
  }));
}

export async function preparePythonLabRuntime({ target = RUNTIME_DIRECTORY } = {}) {
  if (await isCurrentRuntime(target)) {
    console.log(`[python-lab] Pyodide ${PYODIDE_VERSION} runtime is already verified.`);
    return;
  }

  const tempRoot = await mkdtemp(join(tmpdir(), 'my-study-pyodide-'));
  const archivePath = join(tempRoot, 'pyodide-core.tar.bz2');
  const extracted = join(tempRoot, 'core');
  const staged = join(tempRoot, 'runtime');
  await mkdir(extracted, { recursive: true });
  await mkdir(staged, { recursive: true });

  try {
    await downloadVerified(CORE_ARCHIVE_URL, CORE_ARCHIVE_SHA256, archivePath);
    execFileSync('tar', ['-xjf', archivePath, '-C', extracted], { stdio: 'inherit' });

    const coreAssets = [];
    for (const fileName of CORE_FILES) {
      const source = await findFile(extracted, fileName);
      if (!source) throw new Error(`Pyodide core archive is missing ${fileName}`);
      const bytes = await readFile(source);
      await writeFile(join(staged, fileName), bytes);
      coreAssets.push({ path: fileName, sha256: sha256(bytes) });
    }

    const lockfile = JSON.parse(await readFile(join(staged, 'pyodide-lock.json'), 'utf8'));
    const closure = getPackageClosure(lockfile, ['numpy']);
    const wheels = closure.filter((entry) => entry.file_name);
    const uniqueWheels = new Map();
    for (const entry of wheels) {
      if (!/^[a-f0-9]{64}$/i.test(entry.sha256 ?? '')) {
        throw new Error(`Pyodide package ${entry.name} has no valid SHA-256 digest.`);
      }
      const fileName = String(entry.file_name);
      const url = resolvePackageUrl(fileName);
      const prior = uniqueWheels.get(fileName);
      if (prior && prior.sha256 !== entry.sha256) {
        throw new Error(`Conflicting hashes for Pyodide package asset: ${fileName}`);
      }
      uniqueWheels.set(fileName, { fileName, url, sha256: entry.sha256 });
    }

    const wheelAssets = [];
    await downloadPool([...uniqueWheels.values()], 4, async (wheel) => {
      const path = wheel.fileName.replaceAll('\\', '/');
      const asset = await downloadVerified(wheel.url, wheel.sha256, join(staged, path));
      wheelAssets.push({ path, sha256: asset.sha256 });
    });

    const assets = [...coreAssets, ...wheelAssets].sort((a, b) => a.path.localeCompare(b.path));
    const manifest = {
      version: PYODIDE_VERSION,
      coreArchiveSha256: CORE_ARCHIVE_SHA256,
      packages: closure.map((entry) => ({ name: entry.name, version: entry.version })),
      assets,
    };
    await writeFile(join(staged, 'runtime-manifest.json'), JSON.stringify(manifest, null, 2) + '\n');

    await rm(target, { recursive: true, force: true });
    await mkdir(dirname(target), { recursive: true });
    await rename(staged, target);
    console.log(`[python-lab] Prepared Pyodide ${PYODIDE_VERSION} with NumPy and ${wheelAssets.length} verified package assets.`);
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  preparePythonLabRuntime().catch((error) => {
    console.error('[python-lab] Runtime preparation failed:', error);
    process.exitCode = 1;
  });
}
