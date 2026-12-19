import assert from 'node:assert/strict';
import http from 'node:http';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { afterEach, test } from 'node:test';
import { createServer } from '../server.js';

const servers = new Set();
const runFile = promisify(execFile);
const testProviderEnv = { ANTHROPIC_API_KEY: 'private-test-key', MIDNIGHT_ANTHROPIC_MODEL: 'test-model' };
const testGeneration = { providerId: 'anthropic', model: 'test-model', kind: 'speech', locale: 'en' };

async function generate(origin, input = testGeneration) {
  return fetch(`${origin}/api/generate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input)
  });
}

async function sendChunks(origin, chunks) {
  return new Promise((resolve, reject) => {
    const request = http.request(`${origin}/api/generate`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }
    }, (response) => {
      const body = [];
      response.on('data', (chunk) => body.push(chunk));
      response.once('end', () => {
        try {
          resolve({ status: response.statusCode, body: JSON.parse(Buffer.concat(body).toString()) });
        } catch (error) {
          reject(error);
        }
      });
      response.once('error', reject);
    });
    request.once('error', reject);
    for (const chunk of chunks) request.write(chunk);
    request.end();
  });
}

async function withServer(options, callback) {
  const server = createServer(options);
  servers.add(server);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  try {
    return await callback(`http://127.0.0.1:${address.port}`, server);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    servers.delete(server);
  }
}

afterEach(async () => {
  await Promise.all([...servers].map((server) => new Promise((resolve) => server.close(resolve))));
  servers.clear();
});

test('provider listing exposes only configured provider names and model ids', async () => {
  const env = {
    MIDNIGHT_COMPATIBLE_API_KEY: 'sk-compatible-secret',
    MIDNIGHT_COMPATIBLE_MODEL: 'compat-model',
    MIDNIGHT_COMPATIBLE_BASE_URL: 'https://provider.example/v1',
    ANTHROPIC_API_KEY: 'anthropic-secret',
    MIDNIGHT_ANTHROPIC_MODEL: 'claude-model',
    GOOGLE_API_KEY: 'google-secret',
    MIDNIGHT_GOOGLE_MODEL: 'gemini-model'
  };
  await withServer({ env }, async (origin) => {
    const response = await fetch(`${origin}/api/providers`);
    const json = await response.json();
    assert.equal(response.status, 200);
    assert.deepEqual(json.providers, [
      { id: 'compatible', name: 'OpenAI compatible', models: ['compat-model'] },
      { id: 'anthropic', name: 'Anthropic', models: ['claude-model'] },
      { id: 'google', name: 'Google Gemini', models: ['gemini-model'] }
    ]);
    const serialized = JSON.stringify(json);
    for (const secret of ['sk-compatible-secret', 'anthropic-secret', 'google-secret', 'provider.example']) {
      assert.equal(serialized.includes(secret), false);
    }
  });
});

test('generate endpoint calls the configured provider APIs and returns extracted text', async () => {
  const env = {
    MIDNIGHT_COMPATIBLE_API_KEY: 'compatible-secret',
    MIDNIGHT_COMPATIBLE_MODEL: 'compat-model',
    MIDNIGHT_COMPATIBLE_BASE_URL: 'https://provider.example/v1',
    ANTHROPIC_API_KEY: 'anthropic-secret',
    MIDNIGHT_ANTHROPIC_MODEL: 'claude-model',
    GOOGLE_API_KEY: 'google-secret',
    MIDNIGHT_GOOGLE_MODEL: 'gemini-model'
  };
  const calls = [];
  const fetchImpl = async (input, options) => {
    const url = String(input);
    calls.push({ url, options });
    if (url.endsWith('/chat/completions')) return Response.json({ choices: [{ message: { content: 'Compat reply' } }] });
    if (url.endsWith('/v1/messages')) return Response.json({ content: [{ type: 'text', text: 'Claude reply' }] });
    return Response.json({ candidates: [{ content: { parts: [{ text: 'Gemini reply' }] } }] });
  };
  await withServer({ env, fetchImpl }, async (origin) => {
    for (const [providerId, model, expectedText] of [
      ['compatible', 'compat-model', 'Compat reply'],
      ['anthropic', 'claude-model', 'Claude reply'],
      ['google', 'gemini-model', 'Gemini reply']
    ]) {
      const response = await fetch(`${origin}/api/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ providerId, model, kind: 'speech', locale: 'en', context: { phase: 'cross' } })
      });
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { text: expectedText, providerId, model });
    }
  });
  assert.equal(calls.length, 3);
  assert.equal(calls[0].url, 'https://provider.example/v1/chat/completions');
  assert.equal(calls[0].options.headers.Authorization, 'Bearer compatible-secret');
  assert.equal(calls[1].options.headers.Authorization, 'Bearer anthropic-secret');
  assert.equal(calls[1].options.headers['anthropic-version'], '2023-06-01');
  assert.equal(calls[2].options.headers['x-goog-api-key'], 'google-secret');
  for (const call of calls) assert.equal(call.options.signal.aborted, false);
});

test('compatible provider supports the Responses API with storage disabled', async () => {
  const env = {
    MIDNIGHT_COMPATIBLE_API_KEY: 'responses-secret',
    MIDNIGHT_COMPATIBLE_MODEL: 'gpt-6.1-sol',
    MIDNIGHT_COMPATIBLE_BASE_URL: 'https://provider.example/v1',
    MIDNIGHT_COMPATIBLE_WIRE_API: 'responses'
  };
  const calls = [];
  const fetchImpl = async (input, options) => {
    calls.push({ url: String(input), options });
    return Response.json({
      output: [{ type: 'message', content: [{ type: 'output_text', text: 'Responses reply' }] }]
    });
  };
  await withServer({ env, fetchImpl }, async (origin) => {
    const response = await fetch(`${origin}/api/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        providerId: 'compatible',
        model: 'gpt-6.1-sol',
        kind: 'speech',
        locale: 'en',
        context: { phase: 'cross', round: 2 }
      })
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { text: 'Responses reply', providerId: 'compatible', model: 'gpt-6.1-sol' });
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://provider.example/v1/responses');
  assert.equal(calls[0].options.headers.Authorization, 'Bearer responses-secret');
  const requestBody = JSON.parse(calls[0].options.body);
  assert.equal(requestBody.model, 'gpt-6.1-sol');
  assert.equal(requestBody.store, false);
  assert.equal(typeof requestBody.instructions, 'string');
  assert.match(requestBody.input, /\"phase\":\"cross\"/);
  assert.equal(requestBody.max_output_tokens, 1200);
});

test('generation refuses unconfigured model ids and sanitizes upstream errors', async () => {
  const env = { ANTHROPIC_API_KEY: 'secret', MIDNIGHT_ANTHROPIC_MODEL: 'claude-model' };
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    return Response.json({ error: { message: 'secret echoed upstream' } }, { status: 401 });
  };
  await withServer({ env, fetchImpl }, async (origin) => {
    const unavailable = await fetch(`${origin}/api/generate`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ providerId: 'anthropic', model: 'unconfigured-model', kind: 'speech', locale: 'en' })
    });
    assert.equal(unavailable.status, 503);
    assert.deepEqual(await unavailable.json(), { error: 'provider_unavailable' });
    assert.equal(calls, 0);

    const failed = await fetch(`${origin}/api/generate`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ providerId: 'anthropic', model: 'claude-model', kind: 'speech', locale: 'en' })
    });
    assert.equal(failed.status, 502);
    const errorBody = await failed.text();
    assert.equal(errorBody.includes('secret'), false);
    assert.equal(errorBody.includes('upstream'), false);
    assert.equal(calls, 1);
  });
});

test('generate endpoint rejects malformed JSON, unsupported tasks, and oversized requests', async () => {
  const env = { ANTHROPIC_API_KEY: 'test-key', MIDNIGHT_ANTHROPIC_MODEL: 'test-model' };
  let upstreamCalls = 0;
  const fetchImpl = async () => {
    upstreamCalls += 1;
    return Response.json({ content: [{ type: 'text', text: 'reply' }] });
  };

  await withServer({ env, fetchImpl }, async (origin) => {
    const malformed = await fetch(`${origin}/api/generate`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{'
    });
    assert.equal(malformed.status, 400);
    assert.deepEqual(await malformed.json(), { error: 'invalid_json' });

    const unsupported = await fetch(`${origin}/api/generate`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ providerId: 'anthropic', model: 'test-model', kind: 'unknown', locale: 'en' })
    });
    assert.equal(unsupported.status, 400);
    assert.deepEqual(await unsupported.json(), { error: 'invalid_request' });

    const oversized = await fetch(`${origin}/api/generate`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: ' '.repeat(64 * 1024 + 1)
    });
    assert.equal(oversized.status, 413);
    assert.deepEqual(await oversized.json(), { error: 'request_too_large' });
  });

  assert.equal(upstreamCalls, 0, 'invalid requests must be rejected before calling a provider');
});

test('compatible provider ignores unsafe or malformed base URLs without exposing configuration', async () => {
  const invalidBases = [
    'http://provider.example/v1',
    'https://user:pass@provider.example/v1',
    'https://provider.example/v1?debug=true',
    'https://provider.example/v1#fragment',
    'not a URL'
  ];

  for (const baseUrl of invalidBases) {
    await withServer({ env: {
      MIDNIGHT_COMPATIBLE_API_KEY: 'test-key',
      MIDNIGHT_COMPATIBLE_MODEL: 'test-model',
      MIDNIGHT_COMPATIBLE_BASE_URL: baseUrl
    } }, async (origin) => {
      const providers = await fetch(`${origin}/api/providers`);
      assert.equal(providers.status, 200);
      assert.deepEqual((await providers.json()).providers, []);

      const response = await fetch(`${origin}/api/generate`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ providerId: 'compatible', model: 'test-model', kind: 'speech', locale: 'en' })
      });
      assert.equal(response.status, 503);
      assert.deepEqual(await response.json(), { error: 'provider_unavailable' });
    });
  }
});

test('static routes use an explicit frontend allowlist and reject cross-origin API access', async () => {
  await withServer({}, async (origin) => {
    const page = await fetch(origin);
    assert.equal(page.status, 200);
    assert.match(page.headers.get('content-security-policy'), /frame-ancestors 'none'/);
    assert.equal((await fetch(`${origin}/package.json`)).status, 404);
    assert.equal((await fetch(`${origin}/src/server-providers.js`)).status, 404);
    const rejected = await fetch(`${origin}/api/providers`, { headers: { Origin: 'https://example.com' } });
    assert.equal(rejected.status, 403);
    for (const route of ['/guide.css', '/src/guide.js', '/outputs/游戏指南.md']) {
      assert.equal((await fetch(`${origin}${route}`)).status, 200);
    }
  });
});

test('upstream failures are sanitized and the same server recovers on the next generation', async () => {
  const failures = [
    () => { throw null; },
    () => { throw undefined; },
    () => { throw 'private-test-key'; },
    () => { throw new Error('private-test-key and provider internals'); },
    () => new Response('<html>private-test-key</html>', { status: 503 }),
    () => new Response(null, { status: 204 }),
    () => new Response('{'),
    () => Response.json(null),
    () => Response.json([]),
    () => Response.json({}),
    () => undefined
  ];
  let pendingFailure;
  const fetchImpl = async () => pendingFailure
    ? pendingFailure()
    : Response.json({ content: [{ type: 'text', text: 'Recovered' }] });
  await withServer({ env: testProviderEnv, fetchImpl }, async (origin) => {
    for (const failure of failures) {
      pendingFailure = failure;
      const failed = await generate(origin);
      assert.equal(failed.status, 502);
      assert.deepEqual(await failed.json(), { error: 'provider_error' });
      pendingFailure = null;
      const recovered = await generate(origin);
      assert.equal(recovered.status, 200);
      assert.equal((await recovered.json()).text, 'Recovered');
    }
  });
});

test('HTTP provider errors discard the response body without parsing provider diagnostics', async () => {
  let parsed = false;
  let canceled = false;
  await withServer({
    env: testProviderEnv,
    fetchImpl: async () => ({
      ok: false,
      json: async () => { parsed = true; throw new Error('private-test-key'); },
      body: { cancel: async () => { canceled = true; } }
    })
  }, async (origin) => {
    const response = await generate(origin);
    assert.equal(response.status, 502);
    assert.deepEqual(await response.json(), { error: 'provider_error' });
  });
  assert.equal(parsed, false);
  assert.equal(canceled, true);
});

test('timeouts during fetch and JSON body reading retain a stable timeout error', async () => {
  for (const name of ['TimeoutError', 'AbortError']) {
    for (const readBody of [false, true]) {
      const fail = () => { throw new DOMException('private-test-key', name); };
      await withServer({
        env: testProviderEnv,
        fetchImpl: async () => readBody ? { ok: true, json: fail } : fail()
      }, async (origin) => {
        const response = await generate(origin);
        assert.equal(response.status, 504);
        assert.deepEqual(await response.json(), { error: 'provider_timeout' });
        assert.equal((await fetch(`${origin}/api/providers`)).status, 200);
      });
    }
  }
});

test('empty, non-object, excessive context, and streamed oversized bodies fail before provider calls', async () => {
  let upstreamCalls = 0;
  await withServer({
    env: testProviderEnv,
    fetchImpl: async () => { upstreamCalls += 1; return Response.json({}); }
  }, async (origin) => {
    const empty = await sendChunks(origin, []);
    assert.deepEqual(empty, { status: 400, body: { error: 'invalid_json' } });
    for (const input of [null, [], 'text', 42]) {
      const response = await generate(origin, input);
      assert.equal(response.status, 400);
      assert.deepEqual(await response.json(), { error: 'invalid_request' });
    }
    const oversized = await sendChunks(origin, [' '.repeat(40 * 1024), ' '.repeat(25 * 1024)]);
    assert.deepEqual(oversized, { status: 413, body: { error: 'request_too_large' } });
    const context = await generate(origin, { ...testGeneration, context: 'x'.repeat(48 * 1024 + 1) });
    assert.equal(context.status, 413);
    assert.deepEqual(await context.json(), { error: 'context_too_large' });
    assert.equal((await fetch(`${origin}/api/providers`)).status, 200);
  });
  assert.equal(upstreamCalls, 0);
});

test('disconnecting a client aborts its upstream generation without affecting later requests', { timeout: 5000 }, async () => {
  let upstreamStarted;
  let upstreamAborted;
  const started = new Promise((resolve) => { upstreamStarted = resolve; });
  const aborted = new Promise((resolve) => { upstreamAborted = resolve; });
  let calls = 0;
  await withServer({
    env: testProviderEnv,
    fetchImpl: async (_url, options) => {
      calls += 1;
      if (calls > 1) return Response.json({ content: [{ type: 'text', text: 'Recovered' }] });
      upstreamStarted();
      return new Promise((_resolve, reject) => {
        options.signal.addEventListener('abort', () => {
          upstreamAborted();
          reject(new DOMException('Client disconnected', 'AbortError'));
        }, { once: true });
      });
    }
  }, async (origin) => {
    const request = http.request(`${origin}/api/generate`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }
    });
    request.on('error', () => {});
    request.end(JSON.stringify(testGeneration));
    await started;
    request.destroy();
    await aborted;
    const recovered = await generate(origin);
    assert.equal(recovered.status, 200);
    assert.equal((await recovered.json()).text, 'Recovered');
  });
});

test('disconnecting during request upload does not call the provider or break the server', { timeout: 5000 }, async () => {
  let calls = 0;
  await withServer({
    env: testProviderEnv,
    fetchImpl: async () => {
      calls += 1;
      return Response.json({ content: [{ type: 'text', text: 'Recovered' }] });
    }
  }, async (origin, server) => {
    const started = new Promise((resolve) => server.once('request', resolve));
    const request = http.request(`${origin}/api/generate`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }
    });
    request.on('error', () => {});
    request.write('{');
    await started;
    request.destroy();
    assert.equal(calls, 0);
    const recovered = await generate(origin);
    assert.equal(recovered.status, 200);
    assert.equal((await recovered.json()).text, 'Recovered');
    assert.equal(calls, 1);
  });
});

test('startup failures report invalid ports and occupied ports without a stack trace', async () => {
  const entry = fileURLToPath(new URL('../server.js', import.meta.url));
  for (const port of ['invalid-private-value', '-1', '65536', '1.5']) {
    await assert.rejects(runFile(process.execPath, [entry], { env: { ...process.env, PORT: port } }), (error) => {
      assert.equal(error.code, 1);
      assert.match(error.stderr, /startup failed: PORT must be an integer/);
      assert.doesNotMatch(error.stderr, /invalid-private-value|at file:/);
      return true;
    });
  }
  await withServer({}, async (origin) => {
    const port = new URL(origin).port;
    await assert.rejects(runFile(process.execPath, [entry], { env: { ...process.env, PORT: port } }), (error) => {
      assert.equal(error.code, 1);
      assert.match(error.stderr, /startup failed: port_in_use/);
      assert.doesNotMatch(error.stderr, /at file:|Unhandled/);
      return true;
    });
  });
});
