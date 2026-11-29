import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { request } from 'node:http';
import { brotliDecompressSync, gunzipSync } from 'node:zlib';
import { after, before, test } from 'node:test';
import { createStaticServer } from '../lighthouse-static-server.mjs';

const mime = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
};

let root;
let server;
let baseUrl;
const source = '<!doctype html><html><body>' + 'My Study performance fixture '.repeat(100) + '</body></html>';

function get(pathname, acceptEncoding) {
  return new Promise((resolve, reject) => {
    const url = new URL(pathname, baseUrl);
    const req = request(url, {
      headers: acceptEncoding ? { 'accept-encoding': acceptEncoding } : {},
    }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => resolve({
        status: res.statusCode,
        headers: res.headers,
        body: Buffer.concat(chunks),
      }));
    });
    req.on('error', reject);
    req.end();
  });
}

before(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'my-study-lighthouse-server-'));
  await mkdir(path.join(root, 'assets'));
  await writeFile(path.join(root, 'index.html'), source);
  await writeFile(path.join(root, 'assets', 'app.js'), source);
  await writeFile(path.join(root, 'assets', 'image.png'), Buffer.from([0, 1, 2, 3]));
  server = createStaticServer({ root, mime, compressionThreshold: 64 });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}/`;
});

after(async () => {
  if (server?.listening) await new Promise((resolve) => server.close(resolve));
  if (root) await rm(root, { recursive: true, force: true });
});

test('serves Brotli for compressible production assets when the client advertises br', async () => {
  const response = await get('/', 'br, gzip');
  assert.equal(response.status, 200);
  assert.equal(response.headers['content-encoding'], 'br');
  assert.match(response.headers.vary ?? '', /accept-encoding/i);
  assert.equal(brotliDecompressSync(response.body).toString(), source);
});

test('falls back to gzip when Brotli is not accepted', async () => {
  const response = await get('/assets/app.js', 'gzip');
  assert.equal(response.status, 200);
  assert.equal(response.headers['content-encoding'], 'gzip');
  assert.equal(gunzipSync(response.body).toString(), source);
});

test('respects q=0 and does not select explicitly rejected Brotli', async () => {
  const response = await get('/assets/app.js', 'br;q=0, gzip;q=1');
  assert.equal(response.status, 200);
  assert.equal(response.headers['content-encoding'], 'gzip');
  assert.equal(gunzipSync(response.body).toString(), source);
});

test('chooses the encoding with the higher quality value', async () => {
  const response = await get('/', 'br;q=0.4, gzip;q=0.8');
  assert.equal(response.status, 200);
  assert.equal(response.headers['content-encoding'], 'gzip');
  assert.equal(gunzipSync(response.body).toString(), source);
});

test('serves identity when compression is not accepted', async () => {
  const response = await get('/', 'identity');
  assert.equal(response.status, 200);
  assert.equal(response.headers['content-encoding'], undefined);
  assert.equal(response.body.toString(), source);
  assert.match(response.headers.vary ?? '', /accept-encoding/i);
});

test('does not compress already-compressed or binary assets', async () => {
  const response = await get('/assets/image.png', 'br, gzip');
  assert.equal(response.status, 200);
  assert.equal(response.headers['content-encoding'], undefined);
  assert.deepEqual(response.body, Buffer.from([0, 1, 2, 3]));
});
