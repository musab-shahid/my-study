import { createServer } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { brotliCompressSync, constants as zlibConstants, gzipSync } from 'node:zlib';

const DEFAULT_COMPRESSION_THRESHOLD = 1024;
const COMPRESSIBLE_TYPES = /^(?:text\/|application\/(?:javascript|json|manifest\+json|xml|xhtml\+xml|wasm)|image\/svg\+xml)/i;

function acceptedEncodings(header = '') {
  const accepted = new Map();
  for (const entry of header.split(',')) {
    const [rawName, ...parameters] = entry.trim().toLowerCase().split(';');
    const name = rawName.trim();
    if (!name) continue;
    let quality = 1;
    for (const parameter of parameters) {
      const match = parameter.trim().match(/^q\s*=\s*(0(?:\.\d{0,3})?|1(?:\.0{0,3})?)$/);
      if (parameter.trim().startsWith('q=')) {
        quality = match ? Number(match[1]) : 0;
      }
    }
    accepted.set(name, quality);
  }

  const wildcard = accepted.get('*');
  return {
    br: accepted.has('br') ? accepted.get('br') : (wildcard ?? 0),
    gzip: accepted.has('gzip') ? accepted.get('gzip') : (wildcard ?? 0),
  };
}

function selectEncoding(header) {
  const qualities = acceptedEncodings(header);
  if (qualities.br <= 0 && qualities.gzip <= 0) return null;
  // Prefer Brotli for equal quality; otherwise honor the client's q-values.
  return qualities.br >= qualities.gzip ? 'br' : 'gzip';
}

/**
 * CI-only static server. It mirrors production content negotiation for
 * compressible text assets without changing production hosting or build output.
 */
export function createStaticServer({ root, mime, compressionThreshold = DEFAULT_COMPRESSION_THRESHOLD }) {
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
      const contentType = mime[ext] || 'application/octet-stream';
      const headers = { 'Content-Type': contentType };
      const isCompressible = COMPRESSIBLE_TYPES.test(contentType)
        && body.length >= compressionThreshold;

      if (isCompressible) {
        headers.Vary = 'Accept-Encoding';
        const encoding = selectEncoding(req.headers['accept-encoding']);
        if (encoding === 'br') {
          headers['Content-Encoding'] = 'br';
          const compressed = brotliCompressSync(body, {
            params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 5 },
          });
          headers['Content-Length'] = compressed.length;
          res.writeHead(200, headers);
          res.end(req.method === 'HEAD' ? undefined : compressed);
          return;
        }
        if (encoding === 'gzip') {
          headers['Content-Encoding'] = 'gzip';
          const compressed = gzipSync(body, { level: 6 });
          headers['Content-Length'] = compressed.length;
          res.writeHead(200, headers);
          res.end(req.method === 'HEAD' ? undefined : compressed);
          return;
        }
      }

      headers['Content-Length'] = body.length;
      res.writeHead(200, headers);
      res.end(req.method === 'HEAD' ? undefined : body);
    } catch {
      res.writeHead(404);
      res.end('not found');
    }
  });
}
