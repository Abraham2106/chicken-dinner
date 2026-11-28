import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { isPineconeError } from '../src/errors.ts';
import {
  assertSchemaCompatible,
  buildCreateIndexBody,
  normalizeIndexSpec,
  parseIndexInfo,
  parseIndexList,
  validateNamespace,
} from '../src/schema.ts';
import type { IndexInfo } from '../src/types.ts';

const info: IndexInfo = {
  name: 'demo-index',
  host: 'demo.svc.pinecone.io',
  ready: true,
  state: 'Ready',
  fields: {
    content: {
      type: 'string',
      embed: { model: 'llama-text-embed-v2', dimension: 1024 },
      sparse_embed: { model: 'pinecone-sparse-english-v0' },
    },
  },
};

describe('schema del índice', () => {
  it('construye el cuerpo de creación con embeddings integrados densos y sparse', () => {
    const body = buildCreateIndexBody({ name: 'demo-index' });
    assert.equal(body['name'], 'demo-index');
    const fields = (body['schema'] as { fields: Record<string, Record<string, unknown>> })['fields'];
    const content = fields['content'];
    assert.equal(content?.['type'], 'string');
    assert.deepEqual(content?.['embed'], { model: 'llama-text-embed-v2' });
    assert.deepEqual(content?.['sparse_embed'], { model: 'pinecone-sparse-english-v0' });
    assert.deepEqual(content?.['full_text_search'], {});
  });

  it('normaliza y valida el nombre del índice', () => {
    assert.equal(normalizeIndexSpec({ name: 'abc' }).name, 'abc');
    assert.throws(() => normalizeIndexSpec({ name: 'Mi_Indice' }), (error: unknown) => isPineconeError(error, 'invalid_input'));
    assert.throws(() => normalizeIndexSpec({ name: '-abc' }), (error: unknown) => isPineconeError(error, 'invalid_input'));
    assert.throws(() => normalizeIndexSpec({ name: 'a'.repeat(46) }), (error: unknown) => isPineconeError(error, 'invalid_input'));
  });

  it('parsea IndexModel sin inventar campos', () => {
    const parsed = parseIndexInfo({
      name: 'demo-index',
      host: 'demo.svc.pinecone.io',
      status: { ready: true, state: 'Ready' },
      schema: { fields: { content: info.fields['content'] } },
    });
    assert.deepEqual(parsed, info);
    assert.throws(() => parseIndexInfo({ name: 'x' }), (error: unknown) => isPineconeError(error, 'parse'));
    assert.throws(
      () => parseIndexList({ indexes: [{ name: 'x' }] }),
      (error: unknown) => isPineconeError(error, 'parse'),
    );
  });

  it('rechaza un índice existente con schema incompatible', () => {
    assert.doesNotThrow(() => assertSchemaCompatible(info, { name: 'demo-index' }));
    assert.throws(
      () => assertSchemaCompatible({ ...info, fields: {} }, { name: 'demo-index' }),
      (error: unknown) => isPineconeError(error, 'schema_mismatch'),
    );
    assert.throws(
      () => assertSchemaCompatible({
        ...info,
        fields: { content: { type: 'string', embed: { model: 'otro' }, sparse_embed: { model: 'pinecone-sparse-english-v0' } } },
      }, { name: 'demo-index' }),
      (error: unknown) => isPineconeError(error, 'schema_mismatch'),
    );
  });

  it('valida namespaces ASCII', () => {
    assert.equal(validateNamespace('__default__'), '__default__');
    assert.throws(() => validateNamespace(''), (error: unknown) => isPineconeError(error, 'invalid_input'));
    assert.throws(() => validateNamespace('mal\nnamespace'), (error: unknown) => isPineconeError(error, 'invalid_input'));
  });
});
