import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createRecordsClient, isPineconeError, parseSearchHits } from '../src/index.ts';
import { createFakeRecordsTransport } from '../src/testing-records.ts';

const auth = { kind: 'gateway', connectionId: 'conn_1' } as const;

describe('cliente de records (API 2025-04 del conector Pinecone)', () => {
  it('crea el índice con create-for-model, espera a que esté listo y usa solo rutas aceptadas', async () => {
    const fake = createFakeRecordsTransport('standing-test', 2);
    const client = createRecordsClient({ auth, indexName: 'standing-test', transport: fake.transport, sleep: async () => {} });
    const index = await client.ensureIndex();
    assert.equal(index.ready, true);
    assert.equal(fake.state.indexCreated, true);
    await client.upsert([{ id: 'r1', text: 'libros de jardineria' }], { namespace: 'ns' });
    const { hits } = await client.search('jardineria', { namespace: 'ns' });
    assert.equal(hits[0]?.id, 'r1');
    assert.equal(hits[0]?.text, 'libros de jardineria');
    for (const request of fake.state.requests) {
      assert.equal(request.hasAuth, false);
      assert.equal(request.version, '2025-04');
      assert.equal(request.path.includes('/documents/'), false);
    }
    const upsert = fake.state.requests.find((request) => request.path.endsWith('/upsert'));
    assert.equal(upsert?.contentType, 'application/x-ndjson');
    assert.equal(upsert?.path, '/indexes/standing-test/records/namespaces/ns/upsert');
  });

  it('reutiliza un índice existente sin volver a crearlo', async () => {
    const fake = createFakeRecordsTransport('standing-test', 0);
    fake.state.indexCreated = true;
    const client = createRecordsClient({ auth, indexName: 'standing-test', transport: fake.transport });
    await client.ensureIndex();
    await client.ensureIndex();
    assert.equal(fake.state.requests.filter((request) => request.path === '/indexes/create-for-model').length, 0);
    assert.equal(fake.state.requests.length, 1);
  });

  it('rechaza un índice con otro modelo de embedding en vez de reutilizarlo', async () => {
    const fake = createFakeRecordsTransport('standing-test', 0);
    fake.state.indexCreated = true;
    const client = createRecordsClient({ auth, indexName: 'standing-test', embedModel: 'otro-modelo', transport: fake.transport });
    await assert.rejects(client.ensureIndex(), (error: unknown) => isPineconeError(error, 'schema_mismatch'));
  });

  it('agota la espera si el índice nunca queda listo', async () => {
    const fake = createFakeRecordsTransport('standing-test', 99);
    const client = createRecordsClient({ auth, indexName: 'standing-test', transport: fake.transport, readinessAttempts: 2, sleep: async () => {} });
    await assert.rejects(client.ensureIndex(), (error: unknown) => isPineconeError(error, 'timeout'));
  });

  it('valida entradas y respuestas', async () => {
    assert.throws(() => createRecordsClient({ auth, indexName: 'Mal_Nombre' }), (error: unknown) => isPineconeError(error, 'invalid_option'));
    const client = createRecordsClient({ auth, indexName: 'standing-test', transport: createFakeRecordsTransport('standing-test', 0).transport });
    await assert.rejects(client.search('  ', { namespace: 'ns' }), (error: unknown) => isPineconeError(error, 'invalid_input'));
    assert.deepEqual(await client.upsert([], { namespace: 'ns' }), { upsertedCount: 0 });
    assert.throws(() => parseSearchHits({ result: { hits: [{ _id: 1 }] } }), (error: unknown) => isPineconeError(error, 'parse'));
  });
});
