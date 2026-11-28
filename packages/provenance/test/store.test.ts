import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isProvenanceError } from '../src/errors.ts';
import { createFileCardStore, createMemoryCardStore } from '../src/store.ts';
import { makeCard } from '../src/testing.ts';

const directories: string[] = [];

after(async () => {
  for (const dir of directories) await rm(dir, { recursive: true, force: true });
});

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'cd-provenance-'));
  directories.push(dir);
  return dir;
}

function cardFor(index: number) {
  return makeCard({
    source: { id: `doc-${index}`, sha1: String(index).repeat(40).slice(0, 40), location: `docs/${index}.md` },
    toolRun: { runId: `run-${index}`, tool: 'box', model: 'gpt-5', provider: 'openai' },
  });
}

describe('store: memoria', () => {
  it('acumula tarjetas encadenadas y verifica la cadena', async () => {
    const store = createMemoryCardStore();
    assert.equal(store.kind, 'memory');
    assert.deepEqual(await store.readAll(), []);
    assert.deepEqual(await store.verify(), { ok: true, checked: 0, problem: null });

    const first = await store.append(cardFor(1));
    const second = await store.append(cardFor(2));
    assert.equal(first.index, 0);
    assert.equal(second.index, 1);
    assert.equal(second.previous, first.hash);
    assert.deepEqual(
      (await store.readAll()).map((card) => card.source.id),
      ['doc-1', 'doc-2'],
    );
    assert.equal((await store.verify()).ok, true);
    assert.equal((await store.entries()).length, 2);
  });
});

describe('store: archivo atómico', () => {
  it('un archivo inexistente es un almacén vacío legítimo', async () => {
    const dir = await tempDir();
    const path = join(dir, 'anidado', 'cards.ndjson');
    const store = createFileCardStore(path);
    assert.equal(store.filePath, path);
    assert.deepEqual(await store.readAll(), []);
    assert.equal((await store.verify()).ok, true);
    await store.append(cardFor(1));
    const persisted = await readFile(path, 'utf8');
    assert.equal(persisted.split('\n').filter((line) => line.length > 0).length, 1);
  });

  it('reabrir el archivo continúa la cadena y conserva los hashes', async () => {
    const dir = await tempDir();
    const path = join(dir, 'cards.ndjson');
    const first = createFileCardStore(path);
    const entry1 = await first.append(cardFor(1));
    const entry2 = await first.append(cardFor(2));

    const reopened = createFileCardStore(path);
    const entries = await reopened.entries();
    assert.equal(entries.length, 2);
    assert.equal(entries[0]?.hash, entry1.hash);
    assert.equal(entries[1]?.hash, entry2.hash);
    assert.equal((await reopened.verify()).ok, true);

    const entry3 = await reopened.append(cardFor(3));
    assert.equal(entry3.index, 2);
    assert.equal(entry3.previous, entry2.hash);
    assert.deepEqual(
      (await createFileCardStore(path).readAll()).map((card) => card.source.id),
      ['doc-1', 'doc-2', 'doc-3'],
    );
  });

  it('serializa appends concurrentes y no deja archivos temporales', async () => {
    const dir = await tempDir();
    const store = createFileCardStore(join(dir, 'cards.ndjson'));
    const entries = await Promise.all([1, 2, 3, 4, 5].map((i) => store.append(cardFor(i))));
    assert.deepEqual(
      entries.map((entry) => entry.index),
      [0, 1, 2, 3, 4],
    );
    const persisted = await store.entries();
    assert.equal(persisted.length, 5);
    for (let i = 1; i < persisted.length; i++) {
      assert.equal(persisted[i]?.previous, persisted[i - 1]?.hash);
    }
    assert.equal((await store.verify()).ok, true);
    assert.deepEqual((await readdir(dir)).sort(), ['cards.ndjson']);
  });

  it('un archivo corrupto es un error, nunca una lista vacía', async () => {
    const dir = await tempDir();
    const path = join(dir, 'cards.ndjson');
    await writeFile(path, '{"no":"es una cadena"}\n', 'utf8');
    const store = createFileCardStore(path);
    await assert.rejects(store.readAll(), (e: unknown) => isProvenanceError(e, 'storage'));
    await assert.rejects(store.verify(), (e: unknown) => isProvenanceError(e, 'storage'));
    await assert.rejects(store.append(cardFor(9)), (e: unknown) => isProvenanceError(e, 'storage'));
    assert.equal(await readFile(path, 'utf8'), '{"no":"es una cadena"}\n');
  });

  it('rechaza una ruta vacía con invalid_option', () => {
    assert.throws(() => createFileCardStore('   '), (e: unknown) => isProvenanceError(e, 'invalid_option'));
  });
});
