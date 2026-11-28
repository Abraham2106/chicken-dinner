import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { CheckpointError, createCheckpointManager, createLocalFileStore } from '../src/index.ts';
import { createFakeControl } from '../src/testing.ts';

test('bitácora con sistema de archivos local: archivo ausente es lista vacía', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'checkpoints-ledger-'));
  try {
    const files = createLocalFileStore();
    const ledgerPath = join(directory, 'nested', 'bitacora.jsonl');
    const manager = createCheckpointManager({
      control: createFakeControl(),
      files,
      ledgerPath,
      now: () => new Date('2026-11-27T00:00:00.000Z'),
    });
    assert.deepEqual(await manager.ledger(), []);
    await manager.create({ comment: 'antes de migrar', reason: 'sin rollback' });
    const entries = await manager.ledger();
    assert.equal(entries.length, 1);
    assert.equal(entries[0]?.at, '2026-11-27T00:00:00.000Z');
    assert.equal(entries[0]?.reason, 'sin rollback');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('lectura local de archivo ausente lanza not_found tipado', async () => {
  const files = createLocalFileStore();
  await assert.rejects(
    () => files.readText(join(tmpdir(), 'checkpoints-archivo-inexistente-9f3a')),
    (error: unknown) => error instanceof CheckpointError && error.code === 'not_found',
  );
});
