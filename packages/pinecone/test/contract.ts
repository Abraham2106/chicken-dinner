// Contrato mínimo que cualquier cliente (token directo o gateway de Sprites)
// debe cumplir contra el servidor HTTP falso. Las dos señales, el rerank y la
// procedencia se comprueban de punta a punta por fetch sobre node:http.

import assert from 'node:assert/strict';

import type { PineconeClient } from '../src/client.ts';
import { PROVENANCE_FIELDS, type DocumentInput, type Provenance } from '../src/types.ts';
import { permissionFilter } from '../src/provenance.ts';
import type { RecordedRequest } from '../src/testing.ts';

export interface ContractFixture {
  readonly indexName: string;
  readonly namespace: string;
  readonly requests: readonly RecordedRequest[];
  readonly mode: 'token' | 'gateway';
}

const QUERY = 'vector database';

function document(id: string, text: string, runId: string, permission: string): DocumentInput {
  const provenance: Provenance = {
    file: `docs/${id}.md`,
    sha1: 'a'.repeat(40),
    runId,
    model: 'gpt-test',
    permission,
  };
  return { id, text, provenance, metadata: { year: 2026 } };
}

function documents(): readonly DocumentInput[] {
  return [
    document('doc-1', 'vector database with integrated embeddings', 'run-1', 'lector'),
    document('doc-2', 'vector only in this passage', 'run-2', 'editor'),
    document('doc-3', 'database only in this passage', 'run-3', 'lector'),
    document('doc-4', 'vector vector extra words', 'run-4', 'lector'),
  ];
}

export async function assertPineconeContract(client: PineconeClient, fixture: ContractFixture): Promise<void> {
  const info = await client.ensureIndex({ name: fixture.indexName });
  assert.equal(info.ready, true);
  assert.ok(info.host.length > 0);
  assert.equal(client.indexHost, info.host);

  const again = await client.ensureIndex({ name: fixture.indexName });
  assert.equal(again.host, info.host);
  const creates = fixture.requests.filter((request) =>
    request.method === 'POST'
    && request.path.endsWith('/indexes')
    && (JSON.parse(request.body) as { name?: string }).name === fixture.indexName);
  assert.equal(creates.length, 1, 'ensureIndex debe ser idempotente');

  const report = await client.upsert(documents(), { namespace: fixture.namespace });
  assert.equal(report.upsertedCount, 4);
  assert.equal(report.batches, 1);
  assert.ok(report.usage.embedTokens !== null && report.usage.embedTokens > 0);

  const dense = await client.search(QUERY, { namespace: fixture.namespace, mode: 'dense', topK: 4 });
  assert.equal(dense.mode, 'dense');
  assert.equal(dense.hits.length, 4);
  assert.equal(dense.hits[0]?.id, 'doc-1');
  assert.equal(dense.hits[0]?.provenance.runId, 'run-1');
  assert.equal(dense.hits[0]?.provenance.file, 'docs/doc-1.md');
  assert.equal(dense.hits[0]?.provenance.model, 'gpt-test');
  assert.equal(dense.hits[0]?.provenance.permission, 'lector');
  assert.equal(dense.hits[0]?.metadata['year'], 2026);
  assert.equal(dense.hits[0]?.signals.sparse, null);

  const sparse = await client.search(QUERY, { namespace: fixture.namespace, mode: 'sparse', topK: 4 });
  assert.equal(sparse.mode, 'sparse');
  assert.equal(sparse.hits[0]?.id, 'doc-1');
  assert.equal(sparse.hits[0]?.signals.dense, null);

  const hybrid = await client.search(QUERY, { namespace: fixture.namespace, topK: 4, fetchK: 4 });
  assert.equal(hybrid.mode, 'hybrid');
  assert.equal(hybrid.hits.length, 4);
  assert.equal(hybrid.hits[0]?.id, 'doc-1');
  assert.equal(hybrid.hits[0]?.ranks.dense, 1);
  assert.equal(hybrid.hits[0]?.ranks.sparse, 1);
  // Las dos señales ordenan distinto: doc-2 y doc-3 intercambian posiciones.
  const byId = new Map(hybrid.hits.map((hit) => [hit.id, hit]));
  assert.notEqual(byId.get('doc-2')?.ranks.dense, byId.get('doc-2')?.ranks.sparse);
  assert.ok(hybrid.hits.every((hit) => hit.score > 0));
  assert.ok(hybrid.usage.dense !== null && hybrid.usage.sparse !== null);

  const reranked = await client.search(QUERY, {
    namespace: fixture.namespace,
    mode: 'dense',
    topK: 3,
    rerank: { enabled: true },
  });
  assert.equal(reranked.reranked, true);
  assert.equal(reranked.hits.length, 3);
  assert.ok(reranked.hits.every((hit) => hit.relevanceScore !== null));
  for (let index = 1; index < reranked.hits.length; index += 1) {
    const previous = reranked.hits[index - 1]?.relevanceScore ?? 0;
    const current = reranked.hits[index]?.relevanceScore ?? 0;
    assert.ok(previous >= current, 'el rerank debe ordenar por relevancia');
  }
  assert.ok(reranked.usage.rerank !== null);

  const fetched = await client.fetch(['doc-1'], { namespace: fixture.namespace });
  assert.equal(fetched.length, 1);
  assert.equal(fetched[0]?.id, 'doc-1');
  assert.equal(fetched[0]?.provenance.sha1, 'a'.repeat(40));
  assert.equal(fetched[0]?.text.includes('vector database'), true);

  const filter = permissionFilter('lector');
  assert.deepEqual(filter, { [PROVENANCE_FIELDS.permission]: { $eq: 'lector' } });
  await client.search(QUERY, { namespace: fixture.namespace, mode: 'dense', topK: 2, filter });
  const searchesWithFilter = fixture.requests.filter((request) =>
    request.path.endsWith('/documents/search')
    && request.body.includes(`"filter":{"${PROVENANCE_FIELDS.permission}"`));
  assert.ok(searchesWithFilter.length >= 1, 'el filtro de procedencia debe viajar en el cuerpo');

  const namespaces = await client.listNamespaces();
  assert.ok(namespaces.some((namespace) => namespace.name === fixture.namespace && namespace.recordCount === 4));

  await client.deleteNamespace(fixture.namespace);
  const afterDelete = await client.listNamespaces();
  assert.equal(afterDelete.some((namespace) => namespace.name === fixture.namespace), false);

  const embedded = await client.embed(['texto uno', 'texto dos']);
  assert.equal(embedded.vectors.length, 2);
  assert.equal(embedded.vectors[0]?.vectorType, 'dense');
  assert.equal(embedded.vectors[0]?.values.length, 3);
  assert.equal(embedded.usage.totalTokens, 8);

  const ownRequests = fixture.requests.filter((request) => fixture.mode === 'gateway'
    ? request.path.includes('/v1/gateway/')
    : !request.path.includes('/v1/gateway/'));
  const controlCalls = ownRequests.filter((request) => request.path.includes('/indexes'));
  assert.ok(controlCalls.length >= 3, 'debe haber list/describe/create de índice');
  if (fixture.mode === 'gateway') {
    assert.ok(ownRequests.every((request) => request.headers['authorization'] === undefined));
    assert.ok(ownRequests.every((request) => request.headers['api-key'] === undefined));
  } else {
    assert.ok(ownRequests.every((request) => typeof request.headers['api-key'] === 'string'));
  }
}
