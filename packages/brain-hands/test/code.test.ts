import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  DEFAULT_WORKSPACE_DIR,
  MAX_SOURCE_BYTES,
  artifactDirectory,
  isCodeArtifact,
  prepareCode,
  sha256Text,
  validateCodeArtifact,
} from '../src/code.ts';
import { isBrainHandsError } from '../src/errors.ts';

describe('código escrito por el modelo', () => {
  it('prepara JavaScript con nombre, ruta y argv por defecto', () => {
    const artifact = prepareCode({ source: 'console.log(1)' });
    assert.equal(artifact.language, 'javascript');
    assert.equal(artifact.filename, 'agent.js');
    assert.equal(artifact.path, `${DEFAULT_WORKSPACE_DIR}/agent.js`);
    assert.deepEqual(artifact.argv, ['node', artifact.path]);
    assert.equal(artifact.sha256, sha256Text('console.log(1)'));
    assert.equal(artifact.bytes, Buffer.byteLength('console.log(1)', 'utf8'));
    assert.equal(artifactDirectory(artifact), DEFAULT_WORKSPACE_DIR);
  });

  it('elige intérprete según el lenguaje', () => {
    assert.equal(prepareCode({ source: 'print(1)', language: 'python' }).filename, 'agent.py');
    assert.deepEqual(prepareCode({ source: 'print(1)', language: 'python' }).argv[0], 'python3');
    assert.equal(prepareCode({ source: 'echo 1', language: 'shell' }).filename, 'agent.sh');
    assert.equal(prepareCode({ source: 'echo 1', language: 'shell' }).argv[0], 'sh');
    assert.equal(prepareCode({ source: 'const x: number = 1', language: 'typescript' }).filename, 'agent.ts');
  });

  it('acepta nombre, directorio y argv explícitos', () => {
    const artifact = prepareCode(
      { source: 'x', filename: 'tarea.mjs', argv: ['node', '--version'] },
      { baseDir: '/tmp/trabajo' },
    );
    assert.equal(artifact.path, '/tmp/trabajo/tarea.mjs');
    assert.deepEqual(artifact.argv, ['node', '--version']);
  });

  it('rechaza código vacío, NUL, demasiado grande y lenguaje desconocido', () => {
    const reject = (input: unknown) => assert.throws(
      () => prepareCode(input as never),
      (error: unknown) => isBrainHandsError(error, 'code_rejected'),
    );
    reject({ source: '' });
    reject({ source: 'a\0b' });
    reject({ source: 'x'.repeat(MAX_SOURCE_BYTES + 1) });
    reject({ source: 'x', language: 'ruby' });
  });

  it('rechaza nombres con traversal y argv inválido', () => {
    assert.throws(
      () => prepareCode({ source: 'x', filename: '../secreto' }),
      (error: unknown) => isBrainHandsError(error, 'invalid_argument'),
    );
    assert.throws(
      () => prepareCode({ source: 'x', argv: [] }),
      (error: unknown) => isBrainHandsError(error, 'code_rejected'),
    );
    assert.throws(
      () => prepareCode({ source: 'x', argv: ['node', ''] }),
      (error: unknown) => isBrainHandsError(error, 'code_rejected'),
    );
  });

  it('reconoce artefactos ya preparados', () => {
    const artifact = prepareCode({ source: 'x' });
    assert.equal(isCodeArtifact(artifact), true);
    assert.equal(isCodeArtifact({ source: 'x' }), false);
    assert.equal(isCodeArtifact(null), false);
  });

  it('revalida artefactos externos: hash, ruta y nombre', () => {
    const artifact = prepareCode({ source: 'x' });
    assert.deepEqual(validateCodeArtifact(artifact), artifact);
    assert.throws(
      () => validateCodeArtifact({ ...artifact, sha256: '0'.repeat(64) }),
      (error: unknown) => isBrainHandsError(error, 'code_rejected'),
    );
    assert.throws(
      () => validateCodeArtifact({ ...artifact, path: '/workspace/../secreto' }),
      (error: unknown) => isBrainHandsError(error, 'invalid_argument'),
    );
    assert.throws(
      () => validateCodeArtifact({ ...artifact, filename: '../secreto' }),
      (error: unknown) => isBrainHandsError(error, 'invalid_argument'),
    );
  });
});
