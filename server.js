import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { generateText, listProviders } from './src/server-providers.js';

const root = path.dirname(fileURLToPath(import.meta.url));
const MAX_REQUEST_BYTES = 64 * 1024;
const publicFiles = new Map([
  ['/', 'index.html'],
  ['/index.html', 'index.html'],
  ['/favicon.svg', 'favicon.svg'],
  ['/styles.css', 'styles.css'],
  ['/guide.css', 'guide.css'],
  ['/src/app.js', 'src/app.js'],
  ['/src/game-engine.js', 'src/game-engine.js'],
  ['/src/i18n.js', 'src/i18n.js'],
  ['/src/translations.js', 'src/translations.js'],
  ['/src/guide.js', 'src/guide.js'],
  ['/outputs/游戏指南.md', 'outputs/游戏指南.md']
]);
const contentTypes = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.md': 'text/markdown; charset=utf-8'
};

function sendJson(response, status, body) {
  if (response.destroyed || response.writableEnded) return;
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
  const bodyError = (code) => Object.assign(new Error(code), { code });
  const declaredSize = Number(request.headers['content-length'] || 0);
  if (declaredSize > MAX_REQUEST_BYTES) {
    request.resume();
    throw bodyError('request_too_large');
  }
  return new Promise((resolve, reject) => {
    let chunks = [];
    let total = 0;
    let settled = false;
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      request.off('data', onData);
      request.off('end', onEnd);
      request.off('aborted', onAborted);
      request.off('error', onError);
      chunks = [];
      if (error) reject(error);
      else resolve(value);
    };
    const onData = (chunk) => {
      total += chunk.length;
      if (total > MAX_REQUEST_BYTES) {
        finish(bodyError('request_too_large'));
        request.resume();
      } else chunks.push(chunk);
    };
    const onEnd = () => {
      try {
        finish(null, JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        finish(bodyError('invalid_json'));
      }
    };
    const onAborted = () => finish(bodyError('request_aborted'));
    const onError = () => finish(bodyError('request_aborted'));
    request.on('data', onData);
    request.once('end', onEnd);
    request.once('aborted', onAborted);
    request.once('error', onError);
    if (request.aborted) onAborted();
  });
}

function apiError(response, error) {
  const errors = {
    invalid_json: [400, 'invalid_json'],
    invalid_request: [400, 'invalid_request'],
    request_aborted: [400, 'request_aborted'],
    request_too_large: [413, 'request_too_large'],
    context_too_large: [413, 'context_too_large'],
    provider_unavailable: [503, 'provider_unavailable'],
    upstream_error: [502, 'provider_error'],
    provider_timeout: [504, 'provider_timeout']
  };
  const [status, code] = (Object.hasOwn(errors, error?.code) && errors[error.code]) || (error?.name === 'TimeoutError' || error?.name === 'AbortError'
    ? [504, 'provider_timeout']
    : [502, 'provider_error']);
  sendJson(response, status, { error: code });
}

export function createServer({ env = process.env, fetchImpl = fetch } = {}) {
  return http.createServer(async (request, response) => {
    const controller = new AbortController();
    request.on('error', () => controller.abort());
    request.once('aborted', () => controller.abort());
    response.once('error', () => response.destroy());
    response.once('close', () => {
      if (!response.writableFinished) controller.abort();
    });
    try {
      let url;
      try {
        url = new URL(request.url || '/', 'http://127.0.0.1');
      } catch {
        sendJson(response, 400, { error: 'invalid_request' });
        return;
      }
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
            sendJson(response, 200, await generateText(input, { env, fetchImpl, signal: controller.signal }));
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
        if (response.destroyed || response.writableEnded) return;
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
    } catch {
      process.stderr.write('[Midnight-ai] request failed: internal_error\n');
      if (response.headersSent) response.destroy();
      else sendJson(response, 500, { error: 'internal_error' });
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const port = Number(process.env.PORT || 4173);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    process.stderr.write('[Midnight-ai] startup failed: PORT must be an integer between 1 and 65535.\n');
    process.exitCode = 1;
  } else {
    const server = createServer();
    server.once('error', (error) => {
      const reason = error?.code === 'EADDRINUSE' ? 'port_in_use' : 'listen_failed';
      process.stderr.write(`[Midnight-ai] startup failed: ${reason} (port ${port}).\n`);
      process.exitCode = 1;
    });
    server.listen(port, '127.0.0.1', () => {
      process.stdout.write('Midnight-ai is running at http://127.0.0.1:' + port + '\n');
    });
  }
}
