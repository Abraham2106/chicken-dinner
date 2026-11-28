import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isOllamaError, OllamaError } from '../src/errors.ts';
import { fetchTransport, resolveEndpoint, SPRITES_GATEWAY_BASE } from '../src/transport.ts';
import { startFakeOllama, jsonReply } from './fakes/ollama-server.ts';

test('gateway de Sprites compone URL sin cabecera Authorization', () => {
  const endpoint = resolveEndpoint('ollama', { kind: 'gateway', connectionId: 'conn-42' });
  assert.equal(endpoint.baseUrl, `${SPRITES_GATEWAY_BASE}/ollama/conn-42`);
  assert.equal(endpoint.headers['authorization'], undefined);
  assert.equal(endpoint.headers['content-type'], 'application/json');
});

test('modo directo usa token solo localmente', () => {
  const endpoint = resolveEndpoint('ollama', {
    kind: 'token',
    token: 'clave-de-prueba',
    baseUrl: 'https://ollama.com/',
  });
  assert.equal(endpoint.baseUrl, 'https://ollama.com');
  assert.equal(endpoint.headers['authorization'], 'Bearer clave-de-prueba');
});

test('opciones inválidas de transporte lanzan OllamaError', () => {
  assert.throws(
    () => resolveEndpoint('ollama', { kind: 'gateway', connectionId: 'a/b' }),
    (error: unknown) => isOllamaError(error, 'invalid_request'),
  );
  assert.throws(
    () => resolveEndpoint('ollama', { kind: 'token', token: '' }),
    (error: unknown) => isOllamaError(error, 'invalid_request'),
  );
  assert.throws(
    () => resolveEndpoint('ollama', { kind: 'token', token: 'x', baseUrl: 'no-url' }),
    (error: unknown) => isOllamaError(error, 'invalid_request'),
  );
  assert.throws(
    () => resolveEndpoint('ollama', {
      kind: 'token',
      token: 'x',
      baseUrl: 'https://api.sprites.dev/v1/gateway/ollama/c1',
    }),
    (error: unknown) => isOllamaError(error, 'invalid_request'),
  );
});

test('fetchTransport habla con un servidor falso y conserva byte a byte el cuerpo', async () => {
  const fake = await startFakeOllama({
    handler: (request) => {
      assert.equal(request.method, 'POST');
      assert.equal(request.path, '/api/chat');
      assert.equal(request.headers['content-type'], 'application/json');
      return jsonReply({ ok: true });
    },
  });
  try {
    const transport = fetchTransport();
    const response = await transport({
      method: 'POST',
      url: `${fake.baseUrl}/api/chat`,
      headers: { 'content-type': 'application/json' },
      body: '{"model":"m","messages":[]}',
    });
    assert.equal(response.status, 200);
    assert.equal(response.headers['content-type'], 'application/json');
    assert.equal(fake.requests[0]?.body, '{"model":"m","messages":[]}');
  } finally {
    await fake.close();
  }
});

test('fallos de red son transport, nunca una respuesta vacía', async () => {
  const transport = fetchTransport((async () => {
    throw new Error('sin red');
  }) as typeof fetch);
  await assert.rejects(
    () => transport({ method: 'GET', url: 'https://ollama.invalid/api/tags', headers: {} }),
    (error: unknown) => error instanceof OllamaError && error.code === 'transport',
  );
});
