// Contrato y casos específicos del almacenamiento atómico en archivos.

import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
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
