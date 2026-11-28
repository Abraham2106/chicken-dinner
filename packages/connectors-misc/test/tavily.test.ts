// Cliente Tavily contra un servidor HTTP falso (node:http).

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { TavilyClient } from '../src/index.ts';
import { assertNoSecret, assertTypedFailure } from './contract.ts';
import { pathOf, sendJson, startFakeServer, type FakeServer } from './fakes/http-server.ts';

const token = 'tavily_token_de_prueba_no_real';
type Mode = 'ok' | 'rate_limited' | 'malformed' | 'incomplete';

let mode: Mode = 'ok';
let server!: FakeServer;
let client!: TavilyClient;

before(async () => {
  server = await startFakeServer((request, response) => {
    if (pathOf(request) !== '/search') {
      sendJson(response, 404, { error: 'ruta no encontrada' });
      return;
    }
    if (mode === 'rate_limited') {
      sendJson(response, 429, {message: `demasiadas llamadas ${token}`});
      return;
    }
    if (mode === 'malformed') {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end('{');
      return;
    }
    if (mode === 'incomplete') {
      sendJson(response, 200, { query: 'x', results: [{ title: 'sin url' }] });
      return;
    }
    sendJson(response, 200, {
      query: 'lang',
      results: [{
        title: 'Uno',
        url: 'https://ejemplo.test/uno',
        content: 'contenido',
        score: 0.9,
        raw_content: 'crudo',
        published_date: '2026-11-27',
        favicon: 'https://ejemplo.test/fav.ico',
      }],
      answer: 'sí',
      response_time: 1.25,
      usage: { credits: 1 },
      request_id: 'req_tavily_1',
    });
  });
  client = new TavilyClient({ auth: { kind: 'token', token }, baseUrl: server.url });
});

after(async () => {
  await server.close();
});

describe('Tavily contra servidor falso', () => {
  it('search traduce los nombres camelCase a snake_case', async () => {
    mode = 'ok';
    const response = await client.search({
      query: 'lang',
      searchDepth: 'advanced',
      maxResults: 3,
      topic: 'news',
      timeRange: 'week',
      includeAnswer: 'basic',
      includeRawContent: 'markdown',
      includeDomains: ['ejemplo.test'],
      includeUsage: true,
    });
    const request = server.requests[server.requests.length - 1];
    assert.ok(request);
    assert.equal(request.headers['authorization'], `Bearer ${token}`);
    const sent = JSON.parse(request.body) as Record<string, unknown>;
    assert.equal(sent['search_depth'], 'advanced');
    assert.equal(sent['max_results'], 3);
    assert.equal(sent['time_range'], 'week');
    assert.equal(sent['include_answer'], 'basic');
    assert.deepEqual(sent['include_domains'], ['ejemplo.test']);
    assert.equal(sent['includeUsage'], undefined);
    assert.equal(response.results[0]?.rawContent, 'crudo');
    assert.equal(response.results[0]?.publishedDate, '2026-11-27');
    assert.equal(response.usage?.['credits'], 1);
  });

  it('rechaza parámetros fuera de rango sin llamar al servidor', async () => {
    const before = server.requests.length;
    await assertTypedFailure(() => client.search({ query: '' }), 'invalid_request');
    await assertTypedFailure(() => client.search({ query: 'x', maxResults: 21 }), 'invalid_request');
    assert.equal(server.requests.length, before);
  });

  it('429 y JSON roto son errores tipados sin credencial', async () => {
    mode = 'rate_limited';
    const rateError = await assertTypedFailure(() => client.search({ query: 'x' }), 'rate_limited');
    assert.equal(rateError.status, 429);
    assertNoSecret(rateError, token);
    mode = 'malformed';
    await assertTypedFailure(() => client.search({ query: 'x' }), 'malformed');
  });

  it('un resultado incompleto no se degrada a lista vacía', async () => {
    mode = 'incomplete';
    await assertTypedFailure(() => client.search({ query: 'x' }), 'malformed');
  });
});
