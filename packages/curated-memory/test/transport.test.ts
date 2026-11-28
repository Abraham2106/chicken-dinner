// Pruebas del transporte HTTP: gateway sin Authorization, token local,
// errores tipados y normalización de headers. Sin red real.
// Fuentes oficiales consultadas:
// - https://docs.fly.io/sprites/concepts/connectors
// - https://fly.io/connectors
// - https://nodejs.org/api/globals.html#fetch
// - https://nodejs.org/api/test.html

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isCuratedMemoryError } from '../src/errors.ts';
import {
  assertHttpSuccess,
  buildSourceRequest,
  fetchTransport,
  gatewayUrl,
  header,
} from '../src/transport.ts';
import type { HttpRequest } from '../src/transport.ts';
import { startFakeHttpServer } from './fakes/http-server.ts';
import type { FakeHttpServer } from './fakes/http-server.ts';

function loopback(server: FakeHttpServer, request: HttpRequest): HttpRequest {
  const url = new URL(`${server.baseUrl}${request.url.pathname}${request.url.search}`);
  return { ...request, url };
}

test('gatewayUrl compone la URL del gateway sin cabecera Authorization', async () => {
  const server = await startFakeHttpServer((_req, res) => {
    res.statusCode = 200;
    res.end('ok');
  });
  try {
    const request = buildSourceRequest({
      auth: { kind: 'gateway', provider: 'github', connectionId: 'conn-1' },
      path: 'v1/archivo.txt',
    });
    assert.equal(
      request.url.toString(),
      'https://api.sprites.dev/v1/gateway/github/conn-1/v1/archivo.txt',
    );
    assert.equal(request.headers['authorization'], undefined);

    const response = await fetchTransport(loopback(server, request));
    assert.equal(response.status, 200);
    assert.equal(new TextDecoder().decode(response.body), 'ok');
    const recorded = server.requests[0];
    assert.ok(recorded !== undefined);
    assert.equal(recorded.url, '/v1/gateway/github/conn-1/v1/archivo.txt');
    assert.equal(recorded.headers['authorization'], undefined);
  } finally {
    await server.close();
  }
});

test('token-local sin allowLocalToken lanza invalid_option', () => {
  assert.throws(
    () =>
      buildSourceRequest({
        auth: { kind: 'token-local', baseUrl: 'http://127.0.0.1:1', token: 'demo-token' },
        path: 'archivo.txt',
      }),
    (error: unknown) => isCuratedMemoryError(error, 'invalid_option'),
  );
});

test('token-local con allowLocalToken envía el bearer al servidor falso', async () => {
  const token = 'demo-token-secreto';
  const server = await startFakeHttpServer((_req, res) => {
    res.statusCode = 200;
    res.end('ok');
  });
  try {
    const request = buildSourceRequest({
      auth: { kind: 'token-local', baseUrl: server.baseUrl, token },
      path: 'archivo.txt',
      allowLocalToken: true,
    });
    assert.equal(request.url.toString(), `${server.baseUrl}/archivo.txt`);
    await fetchTransport(request);
    const recorded = server.requests[0];
    assert.ok(recorded !== undefined);
    assert.equal(recorded.headers.authorization === `Bearer ${token}`, true);
  } finally {
    await server.close();
  }
});

test('assertHttpSuccess lanza remote con status en 500', () => {
  let caught: unknown;
  try {
    assertHttpSuccess(
      { status: 500, headers: {}, body: new TextEncoder().encode('fallo interno del servidor') },
      'fuente de prueba',
    );
  } catch (error) {
    caught = error;
  }
  assert.ok(isCuratedMemoryError(caught, 'remote'));
  assert.equal(caught.status, 500);
  assert.match(caught.message, /fallo interno del servidor/);
});

test('fetchTransport devuelve bytes y normaliza las claves de headers', async () => {
  const server = await startFakeHttpServer((_req, res) => {
    res.statusCode = 200;
    res.setHeader('X-Prueba-Normalizada', 'si');
    res.end('contenido');
  });
  try {
    const request = buildSourceRequest({
      auth: { kind: 'gateway', provider: 'github', connectionId: 'conn-2' },
      path: 'datos.bin',
      headers: { 'X-Entrada': 'valor' },
    });
    const response = await fetchTransport(loopback(server, request));
    assert.equal(response.status, 200);
    assert.equal(new TextDecoder().decode(response.body), 'contenido');
    assert.equal(header(response.headers, 'X-Prueba-Normalizada'), 'si');
    assert.equal(header(response.headers, 'X-PRUEBA-NORMALIZADA'), 'si');
    const recorded = server.requests[0];
    assert.ok(recorded !== undefined);
    assert.equal(recorded.headers['x-entrada'], 'valor');
    assert.equal(Object.keys(response.headers).some((key) => key !== key.toLowerCase()), false);
  } finally {
    await server.close();
  }
});

test('gatewayUrl rechaza segmentos ".." y segmentos vacíos', () => {
  assert.throws(
    () => gatewayUrl('github', 'conn-1', 'a/../b'),
    (error: unknown) => isCuratedMemoryError(error, 'invalid_option'),
  );
  assert.throws(
    () => gatewayUrl('github', 'conn-1', 'a//b'),
    (error: unknown) => isCuratedMemoryError(error, 'invalid_option'),
  );
  assert.throws(
    () => gatewayUrl('github', 'conn-1', '/a/b'),
    (error: unknown) => isCuratedMemoryError(error, 'invalid_option'),
  );
});
