import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { isPineconeError } from '../src/errors.ts';
import { canonicalHeaders, fetchTransport, safeHost } from '../src/http.ts';
import {
  buildUrl,
  endpointFor,
  gatewayBase,
  normalizeBaseUrl,
  normalizeIndexHost,
  normalizePath,
  serializeBody,
} from '../src/request.ts';
import { clientOptionsFor, FAKE_TOKEN, startFakeHttp, startFakePinecone, type FakeHttp, type FakePinecone } from '../src/testing.ts';
import { createPineconeClient } from '../src/client.ts';

describe('transporte y endpoints', () => {
  let fake: FakeHttp;

  before(async () => {
    fake = await startFakeHttp(() => ({ status: 200, body: '{"ok":true}' }));
  });

  after(async () => {
    await fake.close();
  });

  it('fetchTransport habla node:http y normaliza cabeceras', async () => {
    const transport = fetchTransport();
    const response = await transport({
      method: 'POST',
      url: `${fake.baseUrl}/probe`,
      headers: { 'X-Test': 'uno' },
      body: '{"a":1}',
    });
    assert.equal(response.status, 200);
    assert.equal(response.body, '{"ok":true}');
    assert.equal(response.headers['content-type'], 'application/json');
    const request = fake.requests.at(-1);
    assert.equal(request?.method, 'POST');
    assert.equal(request?.path, '/probe');
    assert.equal(request?.headers['x-test'], 'uno');
    assert.equal(request?.body, '{"a":1}');
    assert.deepEqual(canonicalHeaders({ 'API-Key': 'x' }), { 'api-key': 'x' });
  });

  it('fallos de red se tipan sin filtrar la URL', async () => {
    await assert.rejects(
      fetchTransport(async () => { throw new Error('la red falló'); })({ method: 'GET', url: 'https://api.pinecone.io/indexes?key=secreto', headers: {} }),
      (error: unknown) => {
        assert.ok(isPineconeError(error, 'transport'));
        if (!isPineconeError(error)) return false;
        assert.equal(error.message.includes('secreto'), false);
        return true;
      },
    );
    assert.equal(safeHost('https://api.pinecone.io/indexes'), 'api.pinecone.io');
    assert.equal(safeHost('no es url'), 'host desconocido');
  });

  it('valida URLs, hosts y rutas', () => {
    assert.throws(() => normalizeBaseUrl('ftp://x', 'base'), (error: unknown) => isPineconeError(error, 'invalid_option'));
    assert.throws(() => normalizeBaseUrl('https://u:p@x', 'base'), (error: unknown) => isPineconeError(error, 'invalid_option'));
    assert.equal(normalizeIndexHost('demo.svc.pinecone.io'), 'demo.svc.pinecone.io');
    assert.throws(() => normalizeIndexHost('demo.io?q=1'), (error: unknown) => isPineconeError(error, 'invalid_option'));
    assert.throws(() => normalizePath('/indexes/../secret'), (error: unknown) => isPineconeError(error, 'invalid_option'));
    assert.throws(() => normalizePath('indexes'), (error: unknown) => isPineconeError(error, 'invalid_option'));
    assert.equal(serializeBody(undefined), undefined);
    assert.equal(serializeBody({ a: 1 }), '{"a":1}');
  });

  it('compone las tres planes en modo directo', () => {
    const auth = { kind: 'token', token: FAKE_TOKEN, controlBaseUrl: 'http://127.0.0.1:1', inferenceBaseUrl: 'http://127.0.0.1:2' } as const;
    assert.equal(endpointFor(auth, 'control', null).baseUrl, 'http://127.0.0.1:1');
    assert.equal(endpointFor(auth, 'inference', null).baseUrl, 'http://127.0.0.1:2');
    assert.equal(endpointFor(auth, 'data', 'index.svc.pinecone.io').baseUrl, 'https://index.svc.pinecone.io');
    assert.equal(endpointFor(auth, 'control', null).headers['api-key'], FAKE_TOKEN);
    assert.equal(buildUrl(endpointFor(auth, 'control', null), '/indexes', { limit: 2 }), 'http://127.0.0.1:1/indexes?limit=2');
  });

  it('compone las tres planes en modo gateway y rechaza connectionId inválido', () => {
    const auth = { kind: 'gateway', connectionId: 'conn_1', baseUrl: 'http://127.0.0.1:3/gw' } as const;
    assert.equal(gatewayBase(auth), 'http://127.0.0.1:3/gw');
    // Forma real del conector: control e inference en la raíz; datos por nombre de índice.
    assert.equal(endpointFor(auth, 'control', null).baseUrl, 'http://127.0.0.1:3/gw');
    assert.equal(endpointFor(auth, 'inference', null).baseUrl, 'http://127.0.0.1:3/gw');
    assert.equal(endpointFor(auth, 'data', 'demo.svc.pinecone.io', 'demo').baseUrl, 'http://127.0.0.1:3/gw/indexes/demo');
    assert.equal(buildUrl(endpointFor(auth, 'control', null), '/indexes', undefined), 'http://127.0.0.1:3/gw/indexes');
    assert.equal(endpointFor(auth, 'data', 'x', 'demo').headers['api-key'], undefined);
    assert.throws(() => endpointFor(auth, 'data', 'demo.svc.pinecone.io'), (error: unknown) => isPineconeError(error, 'invalid_option'));
    assert.throws(() => endpointFor(auth, 'data', 'x', '../mal'), (error: unknown) => isPineconeError(error, 'invalid_option'));
    assert.throws(
      () => gatewayBase({ kind: 'gateway', connectionId: '../mal' }),
      (error: unknown) => isPineconeError(error, 'invalid_option'),
    );
  });

  it('el gateway no acepta credenciales del Sprite', async () => {
    const server = await startFakePinecone();
    try {
      const transport = fetchTransport();
      const conCredencial = (request: Parameters<typeof transport>[0]) => transport({
        ...request,
        headers: { ...request.headers, authorization: `Bearer ${FAKE_TOKEN}` },
      });
      const client = createPineconeClient(clientOptionsFor(server, 'gateway', conCredencial));
      await assert.rejects(client.listIndexes(), (error: unknown) => isPineconeError(error, 'auth'));
      assert.equal(server.requests.at(-1)?.path.endsWith('/indexes'), true);
      assert.equal(server.requests.at(-1)?.path.includes('/control'), false);
    } finally {
      await server.close();
    }
  });
});
