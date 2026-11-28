// Aislamiento por namespaces, lotes de upsert (96 documentos máximo con
// embeddings integrados) y propagación de fallos de una señal de búsqueda.

import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { createPineconeClient } from '../src/client.ts';
import { isPineconeError } from '../src/errors.ts';
import { clientOptionsFor, startFakePinecone, type FakePinecone } from '../src/testing.ts';
import type { DocumentInput, Provenance } from '../src/types.ts';

function provenance(runId: string): Provenance {
  return { file: `docs/${runId}.md`, sha1: 'b'.repeat(40), runId, model: 'modelo-test', permission: 'lector' };
}

function document(id: string, text: string): DocumentInput {
  return { id, text, provenance: provenance(id) };
}

describe('namespaces y lotes', () => {
  let fake: FakePinecone;

  before(async () => {
    fake = await startFakePinecone();
  });

  after(async () => {
    await fake.close();
  });

  it('el mismo id en dos namespaces no se mezcla', async () => {
    const client = createPineconeClient(clientOptionsFor(fake, 'token'));
    await client.ensureIndex({ name: 'ns-index' });
    await client.upsert([document('mismo-id', 'vector database alpha')], { namespace: 'tenant-a' });
    await client.upsert([document('mismo-id', 'database vector beta')], { namespace: 'tenant-b' });
    const a = await client.fetch(['mismo-id'], { namespace: 'tenant-a' });
    const b = await client.fetch(['mismo-id'], { namespace: 'tenant-b' });
    assert.equal(a[0]?.text, 'vector database alpha');
    assert.equal(b[0]?.text, 'database vector beta');
    assert.notEqual(a[0]?.text, b[0]?.text);
    await client.deleteNamespace('tenant-b');
    assert.equal((await client.fetch(['mismo-id'], { namespace: 'tenant-b' })).length, 0);
    assert.equal((await client.listNamespaces()).some((ns) => ns.name === 'tenant-b'), false);
  });

  it('divide el upsert en lotes de 96 documentos', async () => {
    const batchingFake = await startFakePinecone();
    try {
      const client = createPineconeClient(clientOptionsFor(batchingFake, 'token'));
      await client.ensureIndex({ name: 'batch-index' });
      const documents = Array.from({ length: 200 }, (_unused, index) => document(`d-${index}`, 'vector database'));
      const report = await client.upsert(documents, { namespace: 'bulk' });
      assert.equal(report.batches, 3);
      assert.equal(report.upsertedCount, 200);
      const upserts = batchingFake.requests.filter((request) => request.path.endsWith('/documents/upsert'));
      assert.equal(upserts.length, 3);
      assert.deepEqual(upserts.map((request) => (JSON.parse(request.body) as { documents: unknown[] }).documents.length), [96, 96, 8]);
    } finally {
      await batchingFake.close();
    }
  });

  it('si falla una señal híbrida, la búsqueda entera falla', async () => {
    const failingFake = await startFakePinecone();
    try {
      const client = createPineconeClient(clientOptionsFor(failingFake, 'token'));
      await client.ensureIndex({ name: 'fail-index' });
      await client.upsert([document('doc', 'vector database')], { namespace: 'ns' });
      failingFake.failNext({ method: 'POST', pathIncludes: '/documents/search', status: 429 });
      await assert.rejects(
        client.search('vector database', { namespace: 'ns' }),
        (error: unknown) => isPineconeError(error, 'rate_limited'),
      );
    } finally {
      await failingFake.close();
    }
  });

  it('rechaza metadatos que intentan sobrescribir la procedencia', async () => {
    const client = createPineconeClient(clientOptionsFor(fake, 'token'));
    await client.ensureIndex({ name: 'ns-index' });
    const bad = {
      ...document('bad', 'vector database'),
      metadata: { prov_permission: 'admin' },
    };
    await assert.rejects(
      client.upsert([bad], { namespace: 'ns' }),
      (error: unknown) => isPineconeError(error, 'invalid_input'),
    );
  });
});
