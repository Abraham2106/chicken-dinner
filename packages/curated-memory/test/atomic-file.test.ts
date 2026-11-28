// Contrato y casos específicos del almacenamiento atómico en archivos.

import assert from 'node:assert/strict';
import { mkdtemp, readdir, rename as fsRename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { isCuratedMemoryError } from '../src/errors.ts';
import { createAtomicFileStorage } from '../src/storage.ts';
import type { StoredState } from '../src/types.ts';
import { runStorageContract, type StorageFixture } from './contract.ts';

interface FileFixture extends StorageFixture {
  readonly dir: string;
  readonly path: string;
  corrupt(raw: string): Promise<void>;
}

async function makeFixture(): Promise<FileFixture> {
  const dir = await mkdtemp(join(tmpdir(), 'curated-memory-'));
  const path = join(dir, 'state.json');
  return {
    storage: createAtomicFileStorage({ path }),
    dir,
    path,
    async corrupt(raw: string): Promise<void> {
      await writeFile(path, raw, 'utf8');
    },
    async teardown(): Promise<void> {
      await rm(dir, { recursive: true, force: true });
    },
  };
}

runStorageContract('archivo atómico', makeFixture);

const VALID_STATE: StoredState = {
  schema: 1,
  dailyLog: [],
  records: [],
};

test('archivo atómico: JSON inválido se reporta como corrupt', async () => {
  const fixture = await makeFixture();
  try {
    await fixture.corrupt('{ no es json');
    await assert.rejects(
      () => fixture.storage.load(),
      (error: unknown) => isCuratedMemoryError(error, 'corrupt'),
    );
  } finally {
    await fixture.teardown();
  }
});

test('archivo atómico: esquema inválido se reporta como corrupt', async () => {
  const fixture = await makeFixture();
  try {
    await fixture.corrupt(JSON.stringify({ schema: 2, dailyLog: [], records: [] }));
    await assert.rejects(
      () => fixture.storage.load(),
      (error: unknown) => isCuratedMemoryError(error, 'corrupt'),
    );
  } finally {
    await fixture.teardown();
  }
});

test('archivo atómico: la causa del error de corrupción se conserva', async () => {
  const fixture = await makeFixture();
  try {
    await fixture.corrupt('{');
    await assert.rejects(
      () => fixture.storage.load(),
      (error: unknown) => {
        if (!isCuratedMemoryError(error, 'corrupt')) return false;
        assert.ok(error.cause instanceof Error);
        return true;
      },
    );
  } finally {
    await fixture.teardown();
  }
});

test('archivo atómico: no quedan archivos .tmp-* tras guardar', async () => {
  const fixture = await makeFixture();
  try {
    await fixture.storage.save(VALID_STATE);
    const next: StoredState = {
      ...VALID_STATE,
      dailyLog: [{
        id: 'log-temp-check',
        date: '2026-11-27T00:00:00.000Z',
        text: 'entrada de comprobación',
        sources: [{ id: 'src-1', sha1: 'c'.repeat(40) }],
      }],
    };
    await fixture.storage.save(next);

    const names = await readdir(fixture.dir);
    assert.deepEqual(names.filter((name) => name.startsWith('.tmp-')), []);
    assert.deepEqual(names.filter((name) => name.startsWith('.bak-')), []);
    assert.deepEqual(await fixture.storage.load(), next);
  } finally {
    await fixture.teardown();
  }
});

test('archivo atómico: propaga ambos errores si falla reemplazar y restaurar el backup', async () => {
  const fixture = await makeFixture();
  const replaceError = new Error('falló el reemplazo');
  const restoreError = new Error('falló la restauración');
  let renameCount = 0;
  try {
    await fixture.storage.save(VALID_STATE);
    const storage = createAtomicFileStorage({
      path: fixture.path,
      rename: async (source, destination) => {
        renameCount += 1;
        if (renameCount === 1) {
          await fsRename(source, destination);
        } else if (renameCount === 2) {
          throw replaceError;
        } else {
          throw restoreError;
        }
      },
    });

    await assert.rejects(
      () => storage.save({ ...VALID_STATE, dailyLog: [{
        id: 'log-replacement',
        date: '2026-11-28T00:00:00.000Z',
        text: 'reemplazo',
        sources: [{ id: 'src-1', sha1: 'd'.repeat(40) }],
      }] }),
      (error: unknown) => {
        if (!isCuratedMemoryError(error, 'transport')) return false;
        assert.ok(error.cause instanceof AggregateError);
        assert.deepEqual(error.cause.errors, [replaceError, restoreError]);
        return true;
      },
    );
    assert.equal(renameCount, 3);
  } finally {
    await fixture.teardown();
  }
});
