// Cliente Firecrawl v2 contra un servidor HTTP falso (node:http).

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { FirecrawlClient } from '../src/index.ts';
import { assertNoSecret, assertTypedFailure } from './contract.ts';
import { pathOf, sendJson, startFakeServer, type FakeServer } from './fakes/http-server.ts';

const token = 'firecrawl_token_de_prueba_no_real';
type Mode = 'ok' | 'provider_failure' | 'malformed' | 'no_data';

let mode: Mode = 'ok';
let server!: FakeServer;
let client!: FirecrawlClient;

before(async () => {
  server = await startFakeServer((request, response) => {
    const path = pathOf(request);
    if (path === '/scrape') {
      if (mode === 'provider_failure') {
        sendJson(response, 402, { success: false, error: `créditos agotados ${token}` });
        return;
      }
      if (mode === 'malformed') {
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end('no es json');
        return;
      }
      if (mode === 'no_data') {
        sendJson(response, 200, { success: true });
        return;
      }
      sendJson(response, 200, {
        success: true,
        data: {
          markdown: '# Título',
          links: ['https://ejemplo.test/b'],
          metadata: {
            title: 'Título',
            description: 'Descripción',
            sourceURL: 'https://ejemplo.test/a',
            statusCode: 200,
          },
        },
      });
      return;
    }
    if (path === '/crawl') {
      if (mode === 'provider_failure') {
        sendJson(response, 200, { success: false, error: `no se pudo iniciar ${token}` });
        return;
      }
      sendJson(response, 200, { success: true, id: 'job_1', url: 'https://ejemplo.test/a' });
      return;
    }
    sendJson(response, 404, { error: 'ruta no encontrada' });
  });
  client = new FirecrawlClient({ auth: { kind: 'token', token }, baseUrl: server.url });
});

after(async () => {
  await server.close();
});

describe('Firecrawl contra servidor falso', () => {
  it('scrape envía formatos y lee metadatos', async () => {
    mode = 'ok';
    const result = await client.scrape({
      url: 'https://ejemplo.test/a',
      formats: ['markdown', { type: 'json', schema: { type: 'object' } }],
      onlyMainContent: true,
      maxAge: 3600,
    });
    const request = server.requests[server.requests.length - 1];
    assert.ok(request);
    assert.equal(pathOf(request), '/scrape');
    assert.equal(request.headers['authorization'], `Bearer ${token}`);
    const sent = JSON.parse(request.body) as Record<string, unknown>;
    assert.equal(sent['onlyMainContent'], true);
    assert.equal(sent['maxAge'], 3600);
    const formats = sent['formats'] as unknown[];
    assert.equal(formats[0], 'markdown');
    assert.deepEqual(formats[1], { type: 'json', schema: { type: 'object' } });
    assert.equal(result.markdown, '# Título');
    assert.deepEqual(result.links, ['https://ejemplo.test/b']);
    assert.equal(result.title, 'Título');
    assert.equal(result.sourceUrl, 'https://ejemplo.test/a');
    assert.equal(result.statusCode, 200);
  });

  it('crawl devuelve el trabajo y valida la URL', async () => {
    mode = 'ok';
    const job = await client.crawl({
      url: 'https://ejemplo.test/a',
      limit: 10,
      includePaths: ['/blog/**'],
      scrapeOptions: { formats: ['markdown'] },
    });
    const request = server.requests[server.requests.length - 1];
    assert.ok(request);
    const sent = JSON.parse(request.body) as Record<string, unknown>;
    assert.equal(sent['limit'], 10);
    assert.deepEqual(sent['includePaths'], ['/blog/**']);
    assert.ok(sent['scrapeOptions']);
    assert.deepEqual(job, { id: 'job_1', url: 'https://ejemplo.test/a', success: true });
    await assertTypedFailure(() => client.crawl({ url: '' }), 'invalid_request');
  });

  it('success=false y falta de data son errores, nunca resultados vacíos', async () => {
    mode = 'provider_failure';
    const error = await assertTypedFailure(
      () => client.scrape({ url: 'https://ejemplo.test/a' }),
      'api_error',
    );
    assertNoSecret(error, token);
    await assertTypedFailure(
      () => client.crawl({ url: 'https://ejemplo.test/a' }),
      'api_error',
    );
    mode = 'no_data';
    await assertTypedFailure(
      () => client.scrape({ url: 'https://ejemplo.test/a' }),
      'malformed',
    );
  });

  it('HTTP 402 y JSON roto se tipan sin filtrar la credencial', async () => {
    mode = 'provider_failure';
    const error = await assertTypedFailure(
      () => client.scrape({ url: 'https://ejemplo.test/a' }),
      'api_error',
    );
    assertNoSecret(error, token);
    mode = 'malformed';
    await assertTypedFailure(
      () => client.scrape({ url: 'https://ejemplo.test/a' }),
      'malformed',
    );
  });
});
