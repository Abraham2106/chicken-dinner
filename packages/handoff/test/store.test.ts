// Adaptadores concretos del puerto HandoffStore: la suite de contrato corre
// igual para memoria y para node:fs, más las particulares de cada adapter.

import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { isHandoffError, nodeFsStore } from '../src/index.ts';
import { createMemoryHandoffStore, fixtureHandoff } from '../src/testing.ts';
import { runStoreContract } from './contract.ts';

runStoreContract('memory', () => {
  const store = createMemoryHandoffStore({ name: 'contract-memory' });
  return {
    store,
    cleanup(): void {
      store.data.clear();
    },
  };
});

runStoreContract('node:fs', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'handoff-store-contract-'));
  const store = nodeFsStore({ dir, name: 'contract-fs' });
  return {
    store,
    async cleanup(): Promise<void> {
      await rm(dir, { recursive: true, force: true });
    },
  };
});

describe('store en memoria', () => {
  it('read devuelve una copia desacoplada del objeto escrito', async () => {
    const store = createMemoryHandoffStore();
    const handoff = fixtureHandoff({ id: 'copia-1' });
    await store.write(handoff);
    const read = await store.read('copia-1');
    (read as unknown as { identity: { name: string } }).identity.name = 'modificado';
    assert.equal((await store.read('copia-1')).identity.name, 'Agente A');
    assert.equal(handoff.identity.name, 'Agente A');
  });

  it('expone el nombre del adapter', () => {
    assert.equal(createMemoryHandoffStore({ name: 'mem' }).name, 'mem');
    assert.equal(createMemoryHandoffStore().name, 'memory');
  });
});

describe('store node:fs', () => {
  it('crea el directorio si no existe', async () => {
    const root = await mkdtemp(join(tmpdir(), 'handoff-store-fs-'));
    const dir = join(root, 'anidado', 'relevos');
    const store = nodeFsStore({ dir });
    try {
      await store.write(fixtureHandoff({ id: 'fs-1' }));
      assert.deepEqual(await store.list(), ['fs-1']);
      assert.equal((await store.read('fs-1')).id, 'fs-1');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('listar un directorio ausente falla con not_found', async () => {
    const root = await mkdtemp(join(tmpdir(), 'handoff-store-fs-'));
    const store = nodeFsStore({ dir: join(root, 'ausente') });
    try {
      await assert.rejects(
        () => store.list(),
        (error: unknown) => isHandoffError(error, 'not_found'),
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('ignora archivos que no son relevos al listar', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'handoff-store-fs-'));
    const store = nodeFsStore({ dir });
    try {
      await writeFile(join(dir, 'notas.txt'), 'no es un relevo', 'utf8');
      await writeFile(join(dir, 'mal id.json'), '{}', 'utf8');
      await store.write(fixtureHandoff({ id: 'fs-valido' }));
      assert.deepEqual(await store.list(), ['fs-valido']);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
