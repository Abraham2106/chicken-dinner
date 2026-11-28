import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { GatewayError } from '../src/errors.ts';
import {
  byteLength,
  fetchTransport,
  headerValue,
  normalizeHeaders,
  isAbortError,
  requestIdFrom,
  retryAfterMs,
  safeHost,
} from '../src/http.ts';
import { startFakeServer } from '../src/testing.ts';

describe('utilidades HTTP', () => {
  it('normaliza cabeceras y las lee sin importar la caja', () => {
    const headers = normalizeHeaders({ 'X-Request-Id': 'req-1', 'Content-Type': 'application/json' });
    assert.equal(headerValue(headers, 'x-REQUEST-id'), 'req-1');
    assert.equal(headerValue(headers, 'missing'), undefined);
    assert.equal(headerValue(normalizeHeaders(new Headers({ 'X-Test': 'a' })), 'x-test'), 'a');
    assert.equal(headerValue(normalizeHeaders([['X-Array', 'b']]), 'x-array'), 'b');
  });

  it('extrae el request id de cabecera o del cuerpo JSON', () => {
    assert.equal(requestIdFrom({ 'x-request-id': 'req-h' }, '{"request_id":"req-b"}'), 'req-h');
    assert.equal(requestIdFrom({ 'fly-request-id': 'req-f' }, ''), 'req-f');
    assert.equal(requestIdFrom({}, '{"requestId":"req-b"}'), 'req-b');
    assert.equal(requestIdFrom({}, 'no es json'), null);
  });

  it('interpreta Retry-After en segundos o fecha HTTP', () => {
    const now = () => Date.parse('2026-11-27T00:00:00Z');
    assert.equal(retryAfterMs({ 'retry-after': '7' }, now), 7_000);
    assert.equal(retryAfterMs({ 'retry-after': 'Wed, 27 Nov 2026 00:00:30 GMT' }, now), 30_000);
    assert.equal(retryAfterMs({ 'retry-after': 'basura' }, now), null);
    assert.equal(retryAfterMs({ 'retry-after': '1e400' }, now), null);
    assert.equal(retryAfterMs({}, now), null);
  });

  it('detecta abortos sin recursar infinitamente en causas cíclicas', () => {
    const cyclic: { name?: string; cause?: unknown } = { name: 'Error' };
    cyclic.cause = cyclic;
    assert.equal(isAbortError(cyclic), false);
    assert.equal(isAbortError(new DOMException('Aborted', 'AbortError')), true);
  });

  it('cuenta bytes y oculta la ruta al identificar el host', () => {
    assert.equal(byteLength('aé'), 3);
    assert.equal(safeHost('https://api.sprites.dev/v1/gateway/github/conn_1/secret?token=x'), 'api.sprites.dev');
    assert.equal(safeHost('no-es-url'), 'host desconocido');
  });
});

describe('fetchTransport', () => {
  it('habla con un servidor falso de node:http', async () => {
    let seenAuth: string | undefined;
    const server = await startFakeServer((req, res) => {
      seenAuth = req.headers['authorization'];
      res.writeHead(201, { 'content-type': 'application/json', 'x-request-id': 'req-201' });
      res.end('{"created":true}');
    });
    try {
      const transport = fetchTransport();
      const response = await transport({
        method: 'GET',
        url: `${server.url}/repos/acme/issues`,
        headers: { 'content-type': 'application/json' },
      });
      assert.equal(response.status, 201);
      assert.equal(response.body, '{"created":true}');
      assert.equal(response.headers['x-request-id'], 'req-201');
      assert.equal(seenAuth, undefined);
    } finally {
      await server.close();
    }
  });

  it('un fallo de red se convierte en error sin filtrar la URL', async () => {
    const transport = fetchTransport((async () => {
      throw new TypeError('fetch failed');
    }) as unknown as typeof fetch);
    await assert.rejects(
      transport({ method: 'GET', url: 'https://api.test/path?token=SUPERSECRET', headers: {} }),
      (error: unknown) => {
        assert.ok(error instanceof GatewayError);
        assert.equal(error.code, 'transport');
        assert.equal(error.message.includes('api.test'), true);
        assert.equal(error.message.includes('SUPERSECRET'), false);
        return true;
      },
    );
  });
});
