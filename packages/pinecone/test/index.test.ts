// Idempotencia de índice, espera de readiness, carreras y errores: ninguna
// respuesta 4xx/5xx se convierte en "no" ni en lista vacía.

import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { createPineconeClient } from '../src/client.ts';
import { isPineconeError } from '../src/errors.ts';
import { clientOptionsFor, startFakePinecone, type FakePinecone } from '../src/testing.ts';

async function withFake(
  options: Parameters<typeof startFakePinecone>[0],
  run: (fake: FakePinecone) => Promise<void>,
): Promise<void> {
  const fake = await startFakePinecone(options);
  try {
    await run(fake);
  } finally {
    await fake.close();
  }
}

describe('índice idempotente y errores', () => {
  it('crea una sola vez y reutiliza el índice existente', async () => {
    await withFake({}, async (fake) => {
      const client = createPineconeClient(clientOptionsFor(fake, 'token'));
      const first = await client.ensureIndex({ name: 'idem-index' });
      const second = await client.ensureIndex({ name: 'idem-index' });
      assert.equal(first.host, second.host);
      const creates = fake.requests.filter((request) => request.method === 'POST' && request.path.endsWith('/indexes'));
      assert.equal(creates.length, 1);
      assert.deepEqual((await client.listIndexes()).map((index) => index.name), ['idem-index']);
    });
  });

  it('reutiliza un índice sembrado sin crear otro', async () => {
    await withFake({ indexName: 'seed-index' }, async (fake) => {
      const client = createPineconeClient(clientOptionsFor(fake, 'token'));
      const info = await client.ensureIndex({ name: 'seed-index' });
      assert.equal(info.name, 'seed-index');
      assert.equal(fake.requests.some((request) => request.method === 'POST' && request.path.endsWith('/indexes')), false);
    });
  });

  it('espera a que el índice esté listo con sleep inyectado', async () => {
    await withFake({ readyAfterDescribes: 2 }, async (fake) => {
      const delays: number[] = [];
      const client = createPineconeClient({
        ...clientOptionsFor(fake, 'token'),
        readinessDelayMs: 25,
        sleep: async (ms) => { delays.push(ms); },
      });
      const info = await client.ensureIndex({ name: 'slow-index' });
      assert.equal(info.ready, true);
      assert.deepEqual(delays, [25, 25]);
    });
  });

  it('agota los intentos de readiness con error tipado', async () => {
    await withFake({ readyAfterDescribes: 10 }, async (fake) => {
      const client = createPineconeClient({
        ...clientOptionsFor(fake, 'token'),
        readinessAttempts: 1,
        sleep: async () => {},
      });
      await assert.rejects(
        client.ensureIndex({ name: 'never-ready' }),
        (error: unknown) => isPineconeError(error, 'index_not_ready'),
      );
    });
  });

  it('resuelve una carrera de creación (409) volviendo a describir', async () => {
    let raced = false;
    await withFake({
      onRequest: (request, state) => {
        if (request.method === 'POST' && request.path.endsWith('/indexes') && !raced) {
          raced = true;
          state.indexes.set('race-index', {
            name: 'race-index',
            host: new URL(request.path, 'http://127.0.0.1').host,
            status: { ready: true, state: 'Ready' },
            schema: { fields: { content: { type: 'string', embed: { model: 'llama-text-embed-v2' }, sparse_embed: { model: 'pinecone-sparse-english-v0' } } } },
          });
          return { status: 409, body: '{"error":{"code":"ALREADY_EXISTS","message":"Resource already exists."},"status":409}' };
        }
        return undefined;
      },
    }, async (fake) => {
      const client = createPineconeClient(clientOptionsFor(fake, 'token'));
      const info = await client.ensureIndex({ name: 'race-index' });
      assert.equal(info.name, 'race-index');
      assert.equal(raced, true);
    });
  });

  it('rechaza un índice con modelos incompatibles', async () => {
    await withFake({
      onRequest: (request) => request.path.endsWith('/indexes/wrong-model')
        ? {
          status: 200,
          body: JSON.stringify({
            name: 'wrong-model',
            host: 'wrong.svc.pinecone.io',
            status: { ready: true, state: 'Ready' },
            schema: { fields: { content: { type: 'string', embed: { model: 'multilingual-e5-large' }, sparse_embed: { model: 'pinecone-sparse-english-v0' } } } },
          }),
        }
        : undefined,
    }, async (fake) => {
      const client = createPineconeClient(clientOptionsFor(fake, 'token'));
      await assert.rejects(
        client.ensureIndex({ name: 'wrong-model' }),
        (error: unknown) => isPineconeError(error, 'schema_mismatch'),
      );
    });
  });

  it('un 500 al listar índices lanza, no devuelve []', async () => {
    await withFake({}, async (fake) => {
      const client = createPineconeClient(clientOptionsFor(fake, 'token'));
      fake.failNext({ method: 'GET', pathIncludes: '/indexes', status: 503 });
      await assert.rejects(client.listIndexes(), (error: unknown) => isPineconeError(error, 'api'));
      await assert.rejects(client.describeIndex('inexistente'), (error: unknown) => isPineconeError(error, 'not_found'));
      await assert.rejects(client.search('algo'), (error: unknown) => isPineconeError(error, 'invalid_option'));
    });
  });

  it('borra un índice y confirma que desaparece', async () => {
    await withFake({}, async (fake) => {
      const client = createPineconeClient(clientOptionsFor(fake, 'token'));
      await client.ensureIndex({ name: 'borrar-index' });
      await client.deleteIndex('borrar-index');
      await assert.rejects(client.describeIndex('borrar-index'), (error: unknown) => isPineconeError(error, 'not_found'));
      assert.deepEqual(await client.listIndexes(), []);
    });
  });
});
