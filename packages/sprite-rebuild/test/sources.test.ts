// Funciones de fuente exportadas por el paquete: clonación git, descarga de
// archivos remotos e hidratación del índice. Se comprueban con transportes y
// escritor en memoria, registrando las peticiones y los archivos resultantes.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { isSpriteRebuildError } from '../src/errors.ts';
import { cloneGit, fetchRemoteFiles, hydrateIndex } from '../src/sources.ts';
import { createFakeExecutor, createFakeTransport, createMemoryFileWriter } from '../src/testing.ts';
import type { RemoteSourceRef } from '../src/types.ts';
import { jsonReply } from './fakes.ts';

function source(path: string): RemoteSourceRef {
  return {
    auth: { kind: 'gateway', provider: 'box', connectionId: 'conn_box' },
    path,
  };
}

describe('doble de escritor en memoria', () => {
  it('aplica las mismas validaciones de ruta que el escritor real', async () => {
    const writer = createMemoryFileWriter();
    await writer.write('a/b.txt', 'x');
    for (const path of ['a//b.txt', '/absoluto.txt', '../salir.txt', 'a\r\nb.txt']) {
      await assert.rejects(writer.write(path, 'x'), (error: unknown) => isSpriteRebuildError(error, 'invalid_input'));
    }
    assert.deepEqual([...writer.files.keys()], ['a/b.txt']);
  });
});

describe('cloneGit', () => {
  it('compone el argv con --branch y -- sin shell', async () => {
    const executor = createFakeExecutor();
    assert.equal(await cloneGit(executor, {
      repoUrl: 'https://example.invalid/repo.git', ref: 'release', dest: 'workspace/repo',
    }), 'workspace/repo');
    assert.deepEqual(executor.calls[0]?.argv, [
      'git', 'clone', '--branch', 'release', '--', 'https://example.invalid/repo.git', 'workspace/repo',
    ]);

    const plain = createFakeExecutor();
    await cloneGit(plain, { repoUrl: 'https://example.invalid/repo.git', dest: 'workspace/repo' });
    assert.deepEqual(plain.calls[0]?.argv, [
      'git', 'clone', '--', 'https://example.invalid/repo.git', 'workspace/repo',
    ]);
  });

  it('tipa fallos del comando y valida los argumentos', async () => {
    const failing = createFakeExecutor(() => ({ exitCode: 128, stdout: '', stderr: 'no hay repo' }));
    await assert.rejects(cloneGit(failing, {
      repoUrl: 'https://example.invalid/repo.git', dest: 'workspace/repo',
    }), (error: unknown) => {
      assert.ok(isSpriteRebuildError(error, 'executor_failed'));
      assert.equal(error.details['stderr'], 'no hay repo');
      return true;
    });

    for (const spec of [
      { repoUrl: '', dest: 'workspace/repo' },
      { repoUrl: 'https://example.invalid/repo.git', dest: '' },
      { repoUrl: 'https://example.invalid/repo.git', dest: 'workspace/repo', ref: '' },
    ]) {
      await assert.rejects(cloneGit(createFakeExecutor(), spec), (error: unknown) => {
        assert.ok(isSpriteRebuildError(error, 'invalid_input'));
        return true;
      });
    }
  });
});

describe('fetchRemoteFiles', () => {
  it('descarga cada archivo y respeta el orden', async () => {
    const transport = createFakeTransport((request) => {
      if (new URL(request.url).pathname.endsWith('/uno.md')) return { status: 200, body: 'primero' };
      return { status: 200, body: 'segundo' };
    });
    const files = createMemoryFileWriter();
    const written = await fetchRemoteFiles({ transport, files }, [
      { path: 'docs/uno.md', source: source('/files/uno.md') },
      { path: 'docs/dos.md', source: source('/files/dos.md') },
    ]);
    assert.deepEqual(written, ['docs/uno.md', 'docs/dos.md']);
    assert.equal(files.files.get('docs/uno.md'), 'primero');
    assert.equal(files.files.get('docs/dos.md'), 'segundo');
    assert.deepEqual(transport.calls.map((call) => call.url), [
      'https://api.sprites.dev/v1/gateway/box/conn_box/files/uno.md',
      'https://api.sprites.dev/v1/gateway/box/conn_box/files/dos.md',
    ]);
    for (const call of transport.calls) assert.equal(call.headers['authorization'], undefined);
  });

  it('propaga timeoutMs de la fuente a la petición HTTP', async () => {
    const transport = createFakeTransport(async (request) => {
      assert.equal(request.timeoutMs, 20);
      return { status: 200, body: 'x' };
    });
    const written = await fetchRemoteFiles({ transport, files: createMemoryFileWriter() }, [
      { path: 'docs/uno.md', source: { ...source('/files/uno.md'), timeoutMs: 20 } },
    ]);
    assert.deepEqual(written, ['docs/uno.md']);
  });

  it('tipa un 403 y una ruta de escritura traversal', async () => {
    const files = createMemoryFileWriter();
    const denied = createFakeTransport(() => ({ status: 403, body: 'forbidden' }));
    await assert.rejects(fetchRemoteFiles({ transport: denied, files }, [
      { path: 'docs/uno.md', source: source('/files/uno.md') },
    ]), (error: unknown) => {
      assert.ok(isSpriteRebuildError(error, 'api_error'));
      assert.equal(error.status, 403);
      return true;
    });
    assert.equal(files.files.size, 0);

    const ok = createFakeTransport(() => ({ status: 200, body: 'x' }));
    await assert.rejects(fetchRemoteFiles({ transport: ok, files }, [
      { path: '../fuera.md', source: source('/files/uno.md') },
    ]), (error: unknown) => isSpriteRebuildError(error, 'invalid_input'));
    assert.equal(files.files.size, 0);
  });
});

describe('hydrateIndex', () => {
  const entries = [
    { id: 'a', path: 'memoria/a.md', content: 'contenido A' },
    { id: 'b', path: 'memoria/b.md', content: 'contenido B' },
  ];

  it('escribe entradas y un manifiesto sin contenido', async () => {
    const transport = createFakeTransport(() => jsonReply({ entries }));
    const files = createMemoryFileWriter();
    const written = await hydrateIndex({ transport, files }, [{
      name: 'recuerdos', source: source('/indexes/recuerdos'),
    }]);
    assert.deepEqual(written, [
      'memoria/a.md', 'memoria/b.md', '.sprite-rebuild/index/recuerdos.json',
    ]);
    assert.equal(files.files.get('memoria/a.md'), 'contenido A');
    const manifest = files.files.get('.sprite-rebuild/index/recuerdos.json');
    assert.ok(manifest);
    assert.deepEqual(JSON.parse(manifest), {
      name: 'recuerdos', entries: [{ id: 'a', path: 'memoria/a.md' }, { id: 'b', path: 'memoria/b.md' }],
    });
    assert.equal(manifest.includes('contenido A'), false);
  });

  it('acepta el índice como lista y respeta outputPath', async () => {
    const transport = createFakeTransport(() => jsonReply(entries));
    const files = createMemoryFileWriter();
    const written = await hydrateIndex({ transport, files }, [{
      name: 'recuerdos', source: source('/indexes/recuerdos'), outputPath: 'indice/recuerdos.json',
    }]);
    assert.equal(written.at(-1), 'indice/recuerdos.json');
    assert.ok(files.files.has('indice/recuerdos.json'));
  });

  it('rechaza índices mal formados y rutas de entrada peligrosas', async () => {
    const files = createMemoryFileWriter();
    const badShape = createFakeTransport(() => jsonReply({ otra: [] }));
    await assert.rejects(hydrateIndex({ transport: badShape, files }, [{
      name: 'recuerdos', source: source('/indexes/recuerdos'),
    }]), (error: unknown) => isSpriteRebuildError(error, 'invalid_input'));

    const badEntry = createFakeTransport(() => jsonReply({
      entries: [{ id: 'x', path: '../salir.md', content: 'x' }],
    }));
    await assert.rejects(hydrateIndex({ transport: badEntry, files }, [{
      name: 'recuerdos', source: source('/indexes/recuerdos'),
    }]), (error: unknown) => isSpriteRebuildError(error, 'invalid_input'));
    assert.equal(files.files.size, 0);

    const badName = createFakeTransport(() => jsonReply({ entries }));
    await assert.rejects(hydrateIndex({ transport: badName, files }, [{
      name: '../recuerdos', source: source('/indexes/recuerdos'),
    }]), (error: unknown) => isSpriteRebuildError(error, 'invalid_input'));
  });
});
