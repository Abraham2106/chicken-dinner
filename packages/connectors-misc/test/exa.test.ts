// Cliente Exa contra un servidor HTTP falso (node:http), en modo directo.

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { ExaClient } from '../src/index.ts';
import { assertNoSecret, assertTypedFailure } from './contract.ts';
import { pathOf, sendJson, startFakeServer, type FakeServer } from './fakes/http-server.ts';

const token = 'exa_token_de_prueba_no_real';
type Mode = 'ok' | 'unauthorized' | 'malformed' | 'status_error';

let mode: Mode = 'ok';
let server!: FakeServer;
let client!: ExaClient;

before(async () => {
  server = await startFakeServer((request, response) => {
    if (pathOf(request) === '/search') {
      if (mode === 'unauthorized') {
        sendJson(response, 401, { error: `clave inválida ${token}` });
        return;
      }
      if (mode === 'malformed') {
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end('<html>roto</html>');
        return;
      }
      sendJson(response, 200, {
        requestId: 'req_exa_1',
        results: [{
          id: 'res_1',
          url: 'https://ejemplo.test/a',
          title: 'Fuente',
          publishedDate: '2026-11-27',
          score: 0.87,
          text: 'texto',
          highlights: ['uno', 'dos'],
          summary: 'resumen',
        }],
        costDollars: { total: 0.003 },
        searchTime: 0.42,
      });
      return;
    }
    if (pathOf(request) === '/contents') {
      if (mode === 'status_error') {
        sendJson(response, 200, {
          results: [],
          statuses: [{ id: 'res_1', status: 'error', error: `fallo con ${token}` }],
        });
        return;
      }
      sendJson(response, 200, {
        results: [{ id: 'res_1', text: 'contenido', url: 'https://ejemplo.test/a' }],
        statuses: [{ id: 'res_1', status: 'success', source: 'web' }],
      });
      return;
    }
    sendJson(response, 404, { error: 'ruta no encontrada' });
  });
  client = new ExaClient({ auth: { kind: 'token', token }, baseUrl: server.url });
});

after(async () => {
  await server.close();
});

describe('Exa contra servidor falso', () => {
  it('search envía la cabecera x-api-key y normaliza la respuesta', async () => {
    mode = 'ok';
    const response = await client.search({
      query: 'noticias',
      type: 'auto',
      numResults: 1,
      includeDomains: ['ejemplo.test'],
      contents: { text: { maxCharacters: 100 } },
    });
    const request = server.requests[server.requests.length - 1];
    assert.ok(request);
    assert.equal(request.method, 'POST');
    assert.equal(pathOf(request), '/search');
    assert.equal(request.headers['x-api-key'], token);
    assert.equal(request.headers['authorization'], undefined);
    const sent = JSON.parse(request.body) as Record<string, unknown>;
    assert.equal(sent['query'], 'noticias');
    assert.equal(sent['numResults'], 1);
    assert.deepEqual(sent['includeDomains'], ['ejemplo.test']);
    assert.equal(response.results.length, 1);
    assert.equal(response.results[0]?.id, 'res_1');
    assert.deepEqual(response.results[0]?.highlights, ['uno', 'dos']);
    assert.equal(response.costDollars, 0.003);
    assert.equal(response.statuses, undefined);
  });

  it('getContents envía ids y opciones, y conserva los estados', async () => {
    mode = 'ok';
    const response = await client.getContents({
      ids: ['res_1'],
      text: true,
      highlights: { query: 'noticias' },
      maxAgeHours: 24,
    });
    const request = server.requests[server.requests.length - 1];
    assert.ok(request);
    assert.equal(pathOf(request), '/contents');
    const sent = JSON.parse(request.body) as Record<string, unknown>;
    assert.deepEqual(sent['ids'], ['res_1']);
    assert.equal(sent['maxAgeHours'], 24);
    assert.equal(response.statuses?.[0]?.status, 'success');
    assert.equal(response.results[0]?.text, 'contenido');
  });

  it('valida la petición antes de contactar al servidor', async () => {
    mode = 'ok';
    const before = server.requests.length;
    const error = await assertTypedFailure(() => client.search({ query: '' }), 'invalid_request');
    assertNoSecret(error, token);
    assert.equal(server.requests.length, before);
    await assertTypedFailure(
      () => client.search({ query: 'x', numResults: 101 }),
      'invalid_request',
    );
    await assertTypedFailure(() => client.getContents({ ids: [] }), 'invalid_request');
  });

  it('401 se convierte en error auth sin filtrar la credencial', async () => {
    mode = 'unauthorized';
    const error = await assertTypedFailure(() => client.search({ query: 'x' }), 'auth');
    assert.equal(error.status, 401);
    assertNoSecret(error, token);
  });

  it('JSON inválido y estados fallidos son errores tipados', async () => {
    mode = 'malformed';
    await assertTypedFailure(() => client.search({ query: 'x' }), 'malformed');
    mode = 'status_error';
    const error = await assertTypedFailure(() => client.getContents({ ids: ['res_1'] }), 'api_error');
    assertNoSecret(error, token);
  });

  it('acepta un transporte inyectado distinto del fetch por omisión', async () => {
    mode = 'ok';
    const seen: string[] = [];
    const injected = new ExaClient({
      auth: { kind: 'token', token },
      baseUrl: server.url,
      transport: async (request) => {
        seen.push(request.url);
        return { status: 200, body: JSON.stringify({ results: [] }) };
      },
    });
    const response = await injected.search({ query: 'x' });
    assert.deepEqual(response.results, []);
    assert.equal(seen[0], `${server.url}/search`);
  });
});
