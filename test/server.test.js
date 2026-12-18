import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { createServer } from '../server.js';

const servers = new Set();

async function withServer(options, callback) {
  const server = createServer(options);
  servers.add(server);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  try {
    return await callback(`http://127.0.0.1:${address.port}`);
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
  });
});
