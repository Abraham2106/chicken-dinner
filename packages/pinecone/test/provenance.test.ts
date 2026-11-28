import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { isPineconeError } from '../src/errors.ts';
import {
  assertValidProvenance,
  assertValidSha1,
  permissionFilter,
  provenanceDocumentId,
  provenanceFromMetadata,
  provenanceToMetadata,
  sha1Hex,
} from '../src/provenance.ts';
import type { Provenance } from '../src/types.ts';

const valid: Provenance = {
  file: 'docs/manual.md',
  sha1: 'a'.repeat(40),
  runId: 'run-42',
  model: 'claude-test',
  permission: 'lector',
};

describe('metadatos de procedencia', () => {
  it('sha1Hex usa SHA-1 real', () => {
    assert.equal(sha1Hex(''), 'da39a3ee5e6b4b0d3255bfef95601890afd80709');
    assert.equal(sha1Hex('abc'), 'a9993e364706816aba3e25717850c26c9cd0d89d');
  });

  it('valida sha1 y tarjeta completa', () => {
    assertValidSha1('a'.repeat(40));
    assertValidProvenance(valid);
    assert.throws(() => assertValidSha1('ABC'), (error: unknown) => isPineconeError(error, 'provenance'));
    assert.throws(() => assertValidSha1('a'.repeat(39)), (error: unknown) => isPineconeError(error, 'provenance'));
    assert.throws(
      () => assertValidProvenance({ ...valid, runId: '' }),
      (error: unknown) => isPineconeError(error, 'provenance'),
    );
  });

  it('hace round-trip por metadatos sin rellenar campos', () => {
    const metadata = provenanceToMetadata(valid);
    assert.deepEqual(metadata, {
      prov_file: 'docs/manual.md',
      prov_sha1: 'a'.repeat(40),
      prov_run_id: 'run-42',
      prov_model: 'claude-test',
      prov_permission: 'lector',
    });
    assert.deepEqual(provenanceFromMetadata(metadata), valid);
    assert.throws(
      () => provenanceFromMetadata({ ...metadata, prov_sha1: undefined }),
      (error: unknown) => isPineconeError(error, 'provenance'),
    );
    assert.throws(
      () => provenanceFromMetadata({ ...metadata, prov_model: 7 }),
      (error: unknown) => isPineconeError(error, 'provenance'),
    );
  });

  it('construye filtros de permiso e ids deterministas', () => {
    assert.deepEqual(permissionFilter('lector'), { prov_permission: { $eq: 'lector' } });
    assert.throws(() => permissionFilter(''), (error: unknown) => isPineconeError(error, 'provenance'));
    assert.equal(
      provenanceDocumentId('docs/manual.md', 'texto', 2),
      `${sha1Hex('docs/manual.md')}:${sha1Hex('texto')}:2`,
    );
    assert.throws(() => provenanceDocumentId('docs/manual.md', 'texto', -1), (error: unknown) => isPineconeError(error, 'invalid_input'));
  });
});
