import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createApifyClient, fetchTransport, isApifyError, websiteContentCrawlerInput, WEBSITE_CONTENT_CRAWLER_ACTOR } from '../src/index.ts';
import { createManualClock } from '../src/testing.ts';
import { runApifyContract, type ContractFixture } from './contract.ts';
import { startFakeApify } from './fakes/apify-server.ts';

const TOKEN = 'tok-de-prueba-no-real';

async function fixture(mode: 'token' | 'gateway'): Promise<ContractFixture> {
  const fake = mode === 'token'
    ? await startFakeApify({ bearerToken: TOKEN })
    : await startFakeApify({ basePath: '/v1/gateway/apify/conn-123' });
  const auth = mode === 'token'
    ? { kind: 'token' as const, token: TOKEN, baseUrl: fake.base }
    : { kind: 'gateway' as const, connectionId: 'conn-123', baseUrl: fake.base };
  return {
    client: createApifyClient({ auth, transport: fetchTransport() }),
    teardown: () => fake.close(),
    inputOf: async (runId: string) => fake.runs.get(runId)?.input ?? null,
  };
}

runApifyContract('HTTP con token directo', () => fixture('token'));
runApifyContract('HTTP con gateway de Sprites', () => fixture('gateway'));

describe('Apify: autenticación y URL', () => {
  it('en modo token el token va en Authorization y nunca en la URL', async () => {
    const fake = await startFakeApify({ bearerToken: TOKEN });
    try {
      const client = createApifyClient({ auth: { kind: 'token', token: TOKEN, baseUrl: fake.base } });
      await client.searchStore();
      assert.ok(fake.requests.length > 0);
      for (const request of fake.requests) {
        assert.equal(request.authorization, `Bearer ${TOKEN}`);
        assert.ok(!request.search.includes(TOKEN));
        assert.ok(!request.path.includes(TOKEN));
      }
    } finally {
      await fake.close();
    }
  });

  it('en modo gateway ninguna petición lleva Authorization', async () => {
    const fake = await startFakeApify({ basePath: '/v1/gateway/apify/conn-123' });
    try {
      const client = createApifyClient({
        auth: { kind: 'gateway', connectionId: 'conn-123', baseUrl: fake.base },
      });
      await client.searchStore();
      assert.ok(fake.requests.length > 0);
      assert.ok(fake.requests.every((request) => request.authorization === undefined));
      assert.ok(fake.requests.every((request) => request.path.startsWith('/v1/gateway/apify/conn-123/')));
    } finally {
      await fake.close();
    }
  });
});

describe('Apify: errores de API nunca son "no" ni lista vacía', () => {
  it('un 429 en Store se propaga como rate_limited', async () => {
    const fake = await startFakeApify({ bearerToken: TOKEN });
    try {
      const client = createApifyClient({ auth: { kind: 'token', token: TOKEN, baseUrl: fake.base } });
      fake.failNext('/v2/store', 429);
      await assert.rejects(client.searchStore(), (error: unknown) => isApifyError(error, 'rate_limited') && error.status === 429);
    } finally {
      await fake.close();
    }
  });

  it('un 500 al leer un dataset se propaga como api', async () => {
    const fake = await startFakeApify({ bearerToken: TOKEN });
    try {
      const client = createApifyClient({ auth: { kind: 'token', token: TOKEN, baseUrl: fake.base } });
      fake.failNext('/v2/datasets/ds-contract/items', 500);
      await assert.rejects(
        client.listDatasetItems('ds-contract'),
        (error: unknown) => isApifyError(error, 'api') && error.status === 500,
      );
    } finally {
      await fake.close();
    }
  });

  it('un 401 se propaga como auth', async () => {
    const fake = await startFakeApify({ bearerToken: TOKEN });
    try {
      const client = createApifyClient({ auth: { kind: 'token', token: 'incorrecto', baseUrl: fake.base } });
      await assert.rejects(client.searchStore(), (error: unknown) => isApifyError(error, 'auth') && error.status === 401);
    } finally {
      await fake.close();
    }
  });

  it('JSON inválido y array esperado son errores de parseo, no listas vacías', async () => {
    const fake = await startFakeApify({ bearerToken: TOKEN });
    try {
      const client = createApifyClient({ auth: { kind: 'token', token: TOKEN, baseUrl: fake.base } });
      fake.rawNext('/v2/store', 200, 'esto-no-es-json');
      await assert.rejects(client.searchStore(), (error: unknown) => isApifyError(error, 'parse'));
      fake.rawNext('/v2/datasets/ds-contract/items', 200, '{"no":"es array"}');
      await assert.rejects(client.listDatasetItems('ds-contract'), (error: unknown) => isApifyError(error, 'parse'));
    } finally {
      await fake.close();
    }
  });
});

describe('Apify: espera, timeout y abortación', () => {
  it('waitForRun lanza timeout tipado si la corrida nunca termina', async () => {
    const fake = await startFakeApify({ bearerToken: TOKEN, neverFinish: true });
    try {
      const clock = createManualClock();
      const client = createApifyClient({
        auth: { kind: 'token', token: TOKEN, baseUrl: fake.base },
        now: clock.now,
        sleep: async (ms: number) => clock.advance(ms),
      });
      const run = await client.startActor(WEBSITE_CONTENT_CRAWLER_ACTOR, {});
      await assert.rejects(
        client.waitForRun(run.id, { pollIntervalMs: 5, timeoutMs: 20 }),
        (error: unknown) => isApifyError(error, 'timeout') && error.runId === run.id,
      );
    } finally {
      await fake.close();
    }
  });

  it('timeoutMs limita el reloj aunque pollIntervalMs sea mayor', async () => {
    const fake = await startFakeApify({ bearerToken: TOKEN, neverFinish: true });
    try {
      const clock = createManualClock();
      const client = createApifyClient({
        auth: { kind: 'token', token: TOKEN, baseUrl: fake.base },
        now: clock.now,
        sleep: async (ms: number) => clock.advance(ms),
      });
      const run = await client.startActor(WEBSITE_CONTENT_CRAWLER_ACTOR, {});
      const start = clock.now();
      await assert.rejects(
        client.waitForRun(run.id, { pollIntervalMs: 1000, timeoutMs: 20 }),
        (error: unknown) => isApifyError(error, 'timeout'),
      );
      assert.ok(clock.now() - start <= 25);
    } finally {
      await fake.close();
    }
  });

  it('un estado FAILED se devuelve, no se lanza como error', async () => {
    const fake = await startFakeApify({ bearerToken: TOKEN });
    try {
      const client = createApifyClient({ auth: { kind: 'token', token: TOKEN, baseUrl: fake.base } });
      const run = await client.startActor(WEBSITE_CONTENT_CRAWLER_ACTOR, {});
      fake.setRunStatus(run.id, 'FAILED');
      const waited = await client.waitForRun(run.id, { pollIntervalMs: 0, timeoutMs: 1000 });
      assert.equal(waited.status, 'FAILED');
    } finally {
      await fake.close();
    }
  });

  it('una señal abortada termina la espera con error aborted', async () => {
    const fake = await startFakeApify({ bearerToken: TOKEN, neverFinish: true });
    try {
      const client = createApifyClient({ auth: { kind: 'token', token: TOKEN, baseUrl: fake.base } });
      const run = await client.startActor(WEBSITE_CONTENT_CRAWLER_ACTOR, {});
      const controller = new AbortController();
      controller.abort();
      await assert.rejects(
        client.waitForRun(run.id, { signal: controller.signal }),
        (error: unknown) => isApifyError(error, 'aborted'),
      );
    } finally {
      await fake.close();
    }
  });

  it('waitForFinish solo acepta 0..60 segundos', async () => {
    const fake = await startFakeApify({ bearerToken: TOKEN });
    try {
      const client = createApifyClient({ auth: { kind: 'token', token: TOKEN, baseUrl: fake.base } });
      await assert.rejects(
        client.getRun('run-1', { waitForFinish: 61 }),
        (error: unknown) => isApifyError(error, 'invalid_option'),
      );
    } finally {
      await fake.close();
    }
  });
});

describe('Apify: opciones de corrida', () => {
  it('un tope de gasto de 0 es válido y se refleja en la corrida', async () => {
    const fake = await startFakeApify({ bearerToken: TOKEN });
    try {
      const client = createApifyClient({ auth: { kind: 'token', token: TOKEN, baseUrl: fake.base } });
      const run = await client.startActor(WEBSITE_CONTENT_CRAWLER_ACTOR, {}, { maxTotalChargeUsd: 0 });
      const fetched = await client.getRun(run.id);
      assert.equal(fetched.maxTotalChargeUsd, 0);
    } finally {
      await fake.close();
    }
  });

  it('gracefully viaja como parámetro en el abort', async () => {
    const fake = await startFakeApify({ bearerToken: TOKEN });
    try {
      const client = createApifyClient({ auth: { kind: 'token', token: TOKEN, baseUrl: fake.base } });
      const run = await client.startActor(WEBSITE_CONTENT_CRAWLER_ACTOR, {});
      await client.abortRun(run.id, { gracefully: true });
      assert.ok(fake.requests.some((request) => request.path.includes('/abort') && request.search.includes('gracefully=1')));
    } finally {
      await fake.close();
    }
  });
});

describe('Apify: datasets y presets', () => {
  it('fields, omit y desc viajan como parámetros y el servidor los respeta', async () => {
    const fake = await startFakeApify({ bearerToken: TOKEN });
    try {
      const client = createApifyClient({ auth: { kind: 'token', token: TOKEN, baseUrl: fake.base } });
      const page = await client.listDatasetItems<{ n: number }>('ds-contract', {
        limit: 2, desc: true, fields: ['n'],
      });
      assert.deepEqual(page.items.map((item) => item.n), [5, 4]);
      const requests = fake.requests.filter((request) => request.path.endsWith('/items'));
      assert.ok(requests[0]!.search.includes('desc=1'));
      assert.ok(requests[0]!.search.includes('fields=n'));
    } finally {
      await fake.close();
    }
  });

  it('el preset del crawler envía el tope de páginas como input tipado', async () => {
    const fake = await startFakeApify({ bearerToken: TOKEN });
    try {
      const client = createApifyClient({ auth: { kind: 'token', token: TOKEN, baseUrl: fake.base } });
      const input = websiteContentCrawlerInput('https://example.com', { maxCrawlPages: 7 });
      assert.equal(input.maxCrawlPages, 7);
      assert.equal(input.maxResults, 7);
      await client.startActor(WEBSITE_CONTENT_CRAWLER_ACTOR, input);
      const request = fake.requests.find((entry) => entry.method === 'POST' && entry.path.includes('/runs'));
      assert.ok(request?.body);
      const sent = JSON.parse(request.body) as { maxCrawlPages: number; startUrls: Array<{ url: string }> };
      assert.equal(sent.maxCrawlPages, 7);
      assert.equal(sent.startUrls[0]!.url, 'https://example.com/');
    } finally {
      await fake.close();
    }
  });
});
