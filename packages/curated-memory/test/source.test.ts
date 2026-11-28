// Pruebas de obtención de fuentes: sha1 conocido, contenido devuelto y
// propagación de errores tipados sin fuentes vacías. Sin red real.
// Fuentes oficiales consultadas:
// - https://nodejs.org/api/crypto.html
// - https://nodejs.org/api/test.html

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isCuratedMemoryError } from '../src/errors.ts';
import { fetchSource, sha1Hex } from '../src/source.ts';
import { fetchTransport } from '../src/transport.ts';
import type { HttpRequest, HttpTransport } from '../src/transport.ts';
import { startFakeHttpServer } from './fakes/http-server.ts';
import type { FakeHttpServer } from './fakes/http-server.ts';

const SHA1_ABC = 'a9993e364706816aba3e25717850c26c9cd0d89d';

function loopbackTransport(server: FakeHttpServer): HttpTransport {
  return (request: HttpRequest) => {
    const url = new URL(`${server.baseUrl}${request.url.pathname}${request.url.search}`);
    return fetchTransport({ ...request, url });
  };
}

test('sha1Hex coincide con el vector conocido de "abc"', () => {
  assert.equal(sha1Hex(new TextEncoder().encode('abc')), SHA1_ABC);
});

test('fetchSource devuelve bytes, sha1 y contentType', async () => {
  const server = await startFakeHttpServer((_req, res) => {
    res.statusCode = 200;
    res.setHeader('Content-Type', 'text/plain');
    res.end('abc');
  });
  try {
    const source = await fetchSource({
      id: 'fuente-abc',
      path: 'abc.txt',
      auth: { kind: 'gateway', provider: 'github', connectionId: 'conn-1' },
      transport: loopbackTransport(server),
    });
    assert.equal(source.id, 'fuente-abc');
    assert.equal(source.sha1, SHA1_ABC);
    assert.equal(new TextDecoder().decode(source.bytes), 'abc');
    assert.equal(source.contentType, 'text/plain');
  } finally {
    await server.close();
  }
});

test('fetchSource propaga el error 500 del servidor falso', async () => {
  const server = await startFakeHttpServer((_req, res) => {
    res.statusCode = 500;
    res.end('fallo del servidor');
  });
  try {
    await assert.rejects(
      fetchSource({
        id: 'fuente-rota',
        path: 'rota.txt',
        auth: { kind: 'gateway', provider: 'github', connectionId: 'conn-1' },
        transport: loopbackTransport(server),
      }),
      (error: unknown) => isCuratedMemoryError(error, 'remote') && error.status === 500,
    );
  } finally {
    await server.close();
  }
});

test('fetchSource rechaza un id vacío', async () => {
  await assert.rejects(
    fetchSource({
      id: '   ',
      path: 'abc.txt',
      auth: { kind: 'gateway', provider: 'github', connectionId: 'conn-1' },
    }),
    (error: unknown) => isCuratedMemoryError(error, 'invalid_option'),
  );
});

test('fetchSource propaga la negación del token local', async () => {
  await assert.rejects(
    fetchSource({
      id: 'fuente-local',
      path: 'abc.txt',
      auth: { kind: 'token-local', baseUrl: 'http://127.0.0.1:1', token: 'demo-token' },
    }),
    (error: unknown) => isCuratedMemoryError(error, 'invalid_option'),
  );
});
