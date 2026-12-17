import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { generateText, listProviders } from './src/server-providers.js';

const root = path.dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.PORT || 4173);
const MAX_REQUEST_BYTES = 64 * 1024;
const publicFiles = new Map([
  ['/', 'index.html'],
  ['/index.html', 'index.html'],
  ['/favicon.svg', 'favicon.svg'],
  ['/styles.css', 'styles.css'],
  ['/src/app.js', 'src/app.js'],
  ['/src/game-engine.js', 'src/game-engine.js'],
  ['/src/i18n.js', 'src/i18n.js'],
  ['/src/translations.js', 'src/translations.js']
]);
const contentTypes = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml'
};

function sendJson(response, status, body) {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer'
  });
  response.end(JSON.stringify(body));
}

function isSameOrigin(request) {
  const hostHeader = request.headers.host;
  if (!hostHeader) return false;
  let host;
  try {
    host = new URL(`http://${hostHeader}`).hostname;
  } catch {
    return false;
  }
  if (!['localhost', '127.0.0.1', '[::1]', '::1'].includes(host)) return false;
  const origin = request.headers.origin;
  if (!origin) return true;
  try {
    const parsedOrigin = new URL(origin);
    return ['http:', 'https:'].includes(parsedOrigin.protocol) && parsedOrigin.host === hostHeader;
  } catch {
    return false;
  }
}

async function readJsonBody(request) {
  const declaredSize = Number(request.headers['content-length'] || 0);
  if (declaredSize > MAX_REQUEST_BYTES) {
    const error = new Error('request_too_large');
    error.code = 'request_too_large';
    throw error;
  }
  const chunks = [];
  let total = 0;
  for await (const chunk of request) {
    total += chunk.length;
    if (total > MAX_REQUEST_BYTES) {
      const error = new Error('request_too_large');
      error.code = 'request_too_large';
      throw error;
    }
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    const error = new Error('invalid_json');
    error.code = 'invalid_json';
    throw error;
  }
}

function apiError(response, error) {
  const errors = {
    invalid_json: [400, 'invalid_json'],
    invalid_request: [400, 'invalid_request'],
    request_too_large: [413, 'request_too_large'],
    context_too_large: [413, 'context_too_large'],
    provider_unavailable: [503, 'provider_unavailable'],
    upstream_error: [502, 'provider_error']
  };
  const [status, code] = errors[error.code] || (error.name === 'TimeoutError' || error.name === 'AbortError'
    ? [504, 'provider_timeout']
    : [502, 'provider_error']);
  sendJson(response, status, { error: code });
}

export function createServer({ env = process.env, fetchImpl = fetch } = {}) {
  return http.createServer(async (request, response) => {
    const url = new URL(request.url || '/', 'http://127.0.0.1');
    if (url.pathname.startsWith('/api/')) {
      if (!isSameOrigin(request)) {
        sendJson(response, 403, { error: 'origin_forbidden' });
        return;
      }
      if (request.method === 'GET' && url.pathname === '/api/providers') {
        sendJson(response, 200, { providers: listProviders(env) });
        return;
      }
      if (request.method === 'POST' && url.pathname === '/api/generate') {
        if (!/^application\/json(?:;|$)/i.test(request.headers['content-type'] || '')) {
          sendJson(response, 415, { error: 'json_required' });
          return;
        }
        try {
          const input = await readJsonBody(request);
          sendJson(response, 200, await generateText(input, { env, fetchImpl }));
        } catch (error) {
          apiError(response, error);
        }
        return;
      }
      sendJson(response, 404, { error: 'not_found' });
      return;
    }

    if (request.method !== 'GET' && request.method !== 'HEAD') {
      response.writeHead(405, { Allow: 'GET, HEAD' }).end();
      return;
    }
    let decodedPath;
    try {
      decodedPath = decodeURIComponent(url.pathname);
    } catch {
      response.writeHead(400).end('Bad request');
      return;
    }
    const relative = publicFiles.get(decodedPath);
    if (!relative) {
      response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Not found');
      return;
    }
    try {
      const body = await readFile(path.join(root, relative));
      response.writeHead(200, {
        'Content-Type': contentTypes[path.extname(relative)] || 'application/octet-stream',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer',
        'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self'; font-src 'self'; script-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'"
      });
      response.end(request.method === 'HEAD' ? undefined : body);
    } catch {
      response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Not found');
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  createServer().listen(port, '127.0.0.1', () => {
    process.stdout.write('Midnight-ai is running at http://127.0.0.1:' + port + '\n');
  });
}
