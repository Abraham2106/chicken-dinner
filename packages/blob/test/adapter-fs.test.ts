import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, stat, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createFsBlobStore, META_SUFFIX, resolveInside } from '../src/adapter-fs.ts';
import { isBlobError } from '../src/port.ts';
import { runBlobContract } from './contract.ts';

async function freshRoot(): Promise<string> {
  return mkdtemp(join(tmpdir(), 'blob-fs-'));
}

runBlobContract('filesystem', async () => {
  const root = await freshRoot();
  const store = await createFsBlobStore({ root });
  return { store, teardown: () => rm(root, { recursive: true, force: true }) };
});

describe('fs: escrituras y disposición en disco', () => {
  it('el objeto queda como archivo bajo root con su sidecar de metadata', async () => {
    const root = await freshRoot();
    try {
      const store = await createFsBlobStore({ root });
      await store.put('a/b/c.txt', 'hola', { contentType: 'text/plain', metadata: { x: 'y' } });
      assert.equal(await readFile(join(root, 'a', 'b', 'c.txt'), 'utf8'), 'hola');
      const side = JSON.parse(await readFile(join(root, 'a', 'b', 'c.txt' + META_SUFFIX), 'utf8')) as {
        contentType: string;
        metadata: Record<string, string>;
        etag: string;
      };
      assert.equal(side.contentType, 'text/plain');
      assert.deepEqual(side.metadata, { x: 'y' });
      assert.match(side.etag, /^"[0-9a-f]{32}"$/);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('no queda ningún temporal tras escribir', async () => {
    const root = await freshRoot();
    try {
      const store = await createFsBlobStore({ root });
      for (let i = 0; i < 5; i++) await store.put(`t/${i}`, `v${i}`);
      assert.deepEqual(await readdir(join(root, '.tmp')), []);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('borrar elimina el archivo y su sidecar', async () => {
    const root = await freshRoot();
    try {
      const store = await createFsBlobStore({ root });
      await store.put('del/x', 'y');
      await store.delete('del/x');
      await assert.rejects(stat(join(root, 'del', 'x')));
      await assert.rejects(stat(join(root, 'del', 'x' + META_SUFFIX)));
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('un archivo puesto a mano sin sidecar se expone con ETag derivado del contenido', async () => {
    const root = await freshRoot();
    try {
      await mkdir(join(root, 'manual'), { recursive: true });
      await writeFile(join(root, 'manual', 'raw.txt'), 'sin metadata');
      const store = await createFsBlobStore({ root });
      const meta = await store.head('manual/raw.txt');
      assert.equal(meta.size, 'sin metadata'.length);
      assert.equal(meta.contentType, undefined);
      assert.match(meta.etag, /^"[0-9a-f]{32}"$/);
      const listed = await store.list({ prefix: 'manual/' });
      assert.deepEqual(listed.objects.map((o) => o.key), ['manual/raw.txt']);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('el listado no expone sidecars ni el directorio temporal', async () => {
    const root = await freshRoot();
    try {
      const store = await createFsBlobStore({ root });
      await store.put('lst/a', '1');
      await store.put('lst/b', '2');
      const page = await store.list();
      assert.deepEqual(page.objects.map((o) => o.key), ['lst/a', 'lst/b']);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('crea el directorio raíz si no existe', async () => {
    const root = join(await freshRoot(), 'nuevo', 'profundo');
    try {
      await createFsBlobStore({ root });
      assert.ok((await stat(root)).isDirectory());
    } finally {
      await rm(join(root, '..', '..'), { recursive: true, force: true });
    }
  });

  it('los datos sobreviven a crear otra instancia sobre el mismo root', async () => {
    const root = await freshRoot();
    try {
      const a = await createFsBlobStore({ root });
      const meta = await a.put('persist/k', 'duradero', { metadata: { z: '1' } });
      const b = await createFsBlobStore({ root });
      const got = await b.get('persist/k');
      assert.equal(new TextDecoder().decode(got.body), 'duradero');
      assert.equal(got.meta.etag, meta.etag);
      assert.equal(got.meta.metadata['z'], '1');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe('fs: protección contra path traversal', () => {
  it('resolveInside rechaza claves que escapan de root', () => {
    const root = resolve('/tmp/raiz-blob');
    assert.throws(() => resolveInside(root, '../fuera'), (e: unknown) => isBlobError(e) && e.code === 'invalid');
    assert.throws(() => resolveInside(root, 'a/../../fuera'), (e: unknown) => isBlobError(e) && e.code === 'invalid');
  });

  it('rechaza claves que terminan en .meta.json', () => {
    assert.throws(() => resolveInside(resolve('/tmp/r'), 'x' + META_SUFFIX), (e: unknown) => isBlobError(e) && e.code === 'invalid');
  });

  it('rechaza el uso del directorio reservado .tmp', () => {
    assert.throws(() => resolveInside(resolve('/tmp/r'), '.tmp/x'), (e: unknown) => isBlobError(e) && e.code === 'invalid');
    assert.throws(() => resolveInside(resolve('/tmp/r'), 'a/.tmp/x'), (e: unknown) => isBlobError(e) && e.code === 'invalid');
  });

  it('acepta claves normales dentro de root', () => {
    const root = resolve('/tmp/r');
    assert.equal(resolveInside(root, 'a/b.txt'), resolve(root, 'a', 'b.txt'));
  });

  it('put con clave traversal no escribe fuera de root', async () => {
    const root = await freshRoot();
    try {
      const store = await createFsBlobStore({ root });
      await assert.rejects(store.put('../escape.txt', 'x'), (e: unknown) => isBlobError(e) && e.code === 'invalid');
      await assert.rejects(stat(join(root, '..', 'escape.txt')));
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
