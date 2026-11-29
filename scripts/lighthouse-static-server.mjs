import { createServer } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

/**
 * CI-only static server for the Lighthouse production build.
 * Compression negotiation is deliberately not implemented yet; the contract
 * tests exercise the required Brotli/gzip behavior before that implementation.
 */
export function createStaticServer({ root, mime }) {
  const resolvedRoot = path.resolve(root);

  return createServer((req, res) => {
    let urlPath;
    try {
      urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
    } catch {
      res.writeHead(400);
      res.end('bad request');
      return;
    }

    if (urlPath === '/') urlPath = '/index.html';
    const filePath = path.resolve(resolvedRoot, `.${urlPath}`);

    if (filePath !== resolvedRoot && !filePath.startsWith(`${resolvedRoot}${path.sep}`)) {
      res.writeHead(403);
      res.end();
      return;
    }

    let resolvedFile = filePath;
    if (!existsSync(resolvedFile) || statSync(resolvedFile).isDirectory()) {
      resolvedFile = path.join(resolvedRoot, 'index.html');
    }

    try {
      const body = readFileSync(resolvedFile);
      const ext = path.extname(resolvedFile);
      res.writeHead(200, { 'Content-Type': mime[ext] || 'application/octet-stream' });
      res.end(body);
    } catch {
      res.writeHead(404);
      res.end('not found');
    }
  });
}
