import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  CheckpointError,
  createGatewayControl,
  fetchTransport,
  gatewayUrl,
  type HttpRequest,
  type HttpResponse,
  type HttpTransport,
} from '../src/index.ts';

function responder(handler: (request: HttpRequest) => HttpResponse): { transport: HttpTransport; requests: HttpRequest[] } {
  const requests: HttpRequest[] = [];
  return {
    requests,
    transport: async (request) => {
      requests.push(request);
      return handler(request);
    },
  };
}

function response(status: number, body: string): HttpResponse {
  return { status, headers: {}, body: new TextEncoder().encode(body) };
}

const base = { provider: 'sprite', connectionId: 'conn-1' };

test('create por gateway: URL exacta, sin Authorization y NDJSON con ID', async () => {
  const { transport, requests } = responder(() => response(200, '{"event":"working"}\n{"id":"v3","comment":"base"}\n'));
  const control = createGatewayControl({ ...base, transport });
  const info = await control.create({ comment: 'base' });
  assert.equal(info.id, 'v3');
  assert.equal(info.comment, 'base');
  const request = requests[0];
  assert.equal(request?.method, 'POST');
  assert.equal(request?.url.href, 'https://api.sprites.dev/v1/gateway/sprite/conn-1/v1/checkpoint');
  assert.equal(Object.hasOwn(request?.headers ?? {}, 'authorization'), false);
  assert.deepEqual(JSON.parse(new TextDecoder().decode(request?.body ?? new Uint8Array())), { comment: 'base' });
});

test('list por gateway: JSON, include_auto y metadatos', async () => {
  const { transport, requests } = responder(() => response(200, JSON.stringify([
    { id: 'v2', comment: 'inicial', created_at: '2026-01-01T00:00:00.000Z' },
    { id: 'auto-7', automatic: true },
  ])));
  const control = createGatewayControl({ ...base, transport });
  const list = await control.list({ includeAuto: true });
  assert.deepEqual(list.map((item) => item.id), ['v2', 'auto-7']);
  assert.equal(list[0]?.comment, 'inicial');
  assert.equal(list[1]?.automatic, true);
  assert.equal(requests[0]?.url.href, 'https://api.sprites.dev/v1/gateway/sprite/conn-1/v1/checkpoints?include_auto=true');
});

test('respuesta vacía o sin ID es error, nunca lista vacía inventada', async () => {
  const emptyList = createGatewayControl({ ...base, transport: async () => response(200, '') });
  await assert.rejects(
    () => emptyList.list(),
    (error: unknown) => error instanceof CheckpointError && error.code === 'unexpected_output',
  );
  const noId = createGatewayControl({ ...base, transport: async () => response(200, '{"event":"done"}') });
  await assert.rejects(
    () => noId.create({ comment: 'x' }),
    (error: unknown) => error instanceof CheckpointError && error.code === 'parse',
  );
});

test('JSON malformado del gateway es error de parseo tipado', async () => {
  const control = createGatewayControl({ ...base, transport: async () => response(200, '{no es json') });
  await assert.rejects(
    () => control.list(),
    (error: unknown) => error instanceof CheckpointError && error.code === 'parse',
  );
});

test('errores HTTP se tipan con su estado', async () => {
  const control = createGatewayControl({ ...base, transport: async () => response(401, 'denied') });
  await assert.rejects(
    () => control.list(),
    (error: unknown) => error instanceof CheckpointError && error.code === 'auth' && error.status === 401,
  );
});

test('restore por gateway usa la ruta documentada como supuesto', async () => {
  const { transport, requests } = responder(() => response(200, 'ok'));
  const control = createGatewayControl({ ...base, transport });
  const result = await control.restore('v1');
  assert.equal(result.raw, 'ok');
  assert.equal(requests[0]?.url.href, 'https://api.sprites.dev/v1/gateway/sprite/conn-1/v1/checkpoint/v1/restore');
});

test('gatewayUrl valida segmentos y rechaza traversal', () => {
  assert.equal(
    gatewayUrl('sprite', 'conn-1', '/v1/checkpoints').href,
    'https://api.sprites.dev/v1/gateway/sprite/conn-1/v1/checkpoints',
  );
  assert.throws(
    () => gatewayUrl('sprite', 'conn-1', '/v1/../secret'),
    (error: unknown) => error instanceof CheckpointError && error.code === 'invalid',
  );
  assert.throws(
    () => gatewayUrl('sprite', '../conn', '/v1/checkpoints'),
    (error: unknown) => error instanceof CheckpointError && error.code === 'invalid',
  );
});

test('el transporte de gateway rechaza cabecera Authorization', async () => {
  await assert.rejects(
    () => fetchTransport({
      method: 'GET',
      url: gatewayUrl('sprite', 'conn-1', '/v1/checkpoints'),
      headers: { authorization: 'Bearer <falso>' },
    }),
    (error: unknown) => error instanceof CheckpointError && error.code === 'invalid',
  );
});
