import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { isPineconeError } from '../src/errors.ts';
import { embedTexts, rerankDocuments } from '../src/inference.ts';
import { createApiCaller } from '../src/request.ts';
import { startFakeHttp, type FakeHttp, type FakeReply } from '../src/testing.ts';

describe('Inference API (/embed y /rerank)', () => {
  let fake: FakeHttp;
  let reply: (path: string) => FakeReply;

  before(async () => {
    fake = await startFakeHttp((request) => {
      assert.equal(request.headers['api-key'], 'fake-token-solo-para-tests');
      assert.equal(request.headers['x-pinecone-api-version'], '2026-07');
      return reply(request.path);
    });
  });

  after(async () => {
    await fake.close();
  });

  function caller() {
    return createApiCaller({
      auth: {
        kind: 'token',
        token: 'fake-token-solo-para-tests',
        controlBaseUrl: fake.baseUrl,
        inferenceBaseUrl: fake.baseUrl,
      },
    });
  }

  it('genera embeddings densos y envía parámetros del modelo', async () => {
    reply = () => ({
      status: 200,
      body: JSON.stringify({
        model: 'multilingual-e5-large',
        vector_type: 'dense',
        data: [{ vector_type: 'dense', values: [0.1, 0.2] }, { vector_type: 'dense', values: [0.3, 0.4] }],
        usage: { total_tokens: 12 },
      }),
    });
    const result = await embedTexts(caller(), {
      model: 'multilingual-e5-large',
      inputs: ['uno', 'dos'],
      parameters: { input_type: 'passage', truncate: 'END' },
    });
    assert.equal(result.vectors.length, 2);
    assert.equal(result.usage.totalTokens, 12);
    const body = JSON.parse(fake.requests.at(-1)?.body ?? '{}') as {
      model: string;
      inputs: { text: string }[];
      parameters: Record<string, string>;
    };
    assert.equal(body.model, 'multilingual-e5-large');
    assert.deepEqual(body.inputs, [{ text: 'uno' }, { text: 'dos' }]);
    assert.deepEqual(body.parameters, { input_type: 'passage', truncate: 'END' });
  });

  it('parsea embeddings sparse con índices, valores y tokens', async () => {
    reply = () => ({
      status: 200,
      body: JSON.stringify({
        model: 'pinecone-sparse-english-v0',
        vector_type: 'sparse',
        data: [{ vector_type: 'sparse', sparse_indices: [4, 9], sparse_values: [0.7, 0.2], sparse_tokens: ['alfa', 'beta'] }],
        usage: { total_tokens: 5 },
      }),
    });
    const result = await embedTexts(caller(), { model: 'pinecone-sparse-english-v0', inputs: ['alfa beta'] });
    assert.equal(result.vectors[0]?.vectorType, 'sparse');
    assert.deepEqual(result.vectors[0]?.indices, [4, 9]);
    assert.deepEqual(result.vectors[0]?.tokens, ['alfa', 'beta']);
  });

  it('un número de embeddings distinto al de entradas es error de parse', async () => {
    reply = () => ({
      status: 200,
      body: JSON.stringify({ model: 'm', vector_type: 'dense', data: [{ vector_type: 'dense', values: [1] }], usage: {} }),
    });
    await assert.rejects(
      embedTexts(caller(), { model: 'm', inputs: ['uno', 'dos'] }),
      (error: unknown) => isPineconeError(error, 'parse'),
    );
  });

  it('rerank respeta el orden devuelto y valida índices', async () => {
    reply = () => ({
      status: 200,
      body: JSON.stringify({
        model: 'bge-reranker-v2-m3',
        data: [
          { index: 1, score: 0.9, document: { id: 'b', text: 'dos' } },
          { index: 0, score: 0.4, document: { id: 'a', text: 'uno' } },
        ],
        usage: { rerank_units: 2 },
      }),
    });
    const result = await rerankDocuments(caller(), {
      model: 'bge-reranker-v2-m3',
      query: 'consulta',
      documents: [{ id: 'a', text: 'uno' }, { id: 'b', text: 'dos' }],
      topN: 2,
    });
    assert.deepEqual(result.ranked.map((item) => item.index), [1, 0]);
    assert.equal(result.usage.rerankUnits, 2);
    const body = JSON.parse(fake.requests.at(-1)?.body ?? '{}') as { rank_fields: string[]; return_documents: boolean };
    assert.deepEqual(body.rank_fields, undefined);
    assert.equal(body.return_documents, true);
  });

  it('rerank vacío o con índice fuera de rango nunca se vuelve lista vacía', async () => {
    reply = () => ({ status: 200, body: JSON.stringify({ model: 'm', data: [], usage: {} }) });
    await assert.rejects(
      rerankDocuments(caller(), { model: 'm', query: 'q', documents: [{ id: 'a' }] }),
      (error: unknown) => isPineconeError(error, 'parse'),
    );
    reply = () => ({ status: 200, body: JSON.stringify({ model: 'm', data: [{ index: 9, score: 0.5 }], usage: {} }) });
    await assert.rejects(
      rerankDocuments(caller(), { model: 'm', query: 'q', documents: [{ id: 'a' }] }),
      (error: unknown) => isPineconeError(error, 'parse'),
    );
  });
});
