import assert from 'node:assert/strict';
import { test } from 'node:test';

import { CheckpointError, createCliControl, createProcessCommandExecutor, parseCheckpointList } from '../src/index.ts';
import { createFakeCommandExecutor } from '../src/testing.ts';

const ok = { stdout: '', stderr: '', exitCode: 0 };

test('sprite: argv de create, list y restore', async () => {
  const executor = createFakeCommandExecutor(() => ({ ...ok, stdout: 'Checkpoint created: v4\n' }));
  const control = createCliControl({ executor, mode: 'sprite', sprite: 'demo', org: 'acme' });
  await control.create({ comment: 'antes de migrar' });
  await control.list({ includeAuto: true });
  await control.restore('v4');
  assert.deepEqual(executor.calls.map((call) => [...call.argv]), [
    ['sprite', '-o', 'acme', '-s', 'demo', 'checkpoint', 'create', '--comment', 'antes de migrar'],
    ['sprite', '-o', 'acme', '-s', 'demo', 'checkpoint', 'list', '--include-auto'],
    ['sprite', '-o', 'acme', '-s', 'demo', 'checkpoint', 'restore', 'v4'],
  ]);
  assert.equal((await control.list()).length > 0, true);
});

test('sprite-env: checkpoints desde adentro del Sprite', async () => {
  const executor = createFakeCommandExecutor(() => ({ ...ok, stdout: 'Checkpoint created: v1\n' }));
  const control = createCliControl({ executor, mode: 'sprite-env' });
  await control.create({ comment: 'pre-experiment' });
  await control.restore('v1');
  assert.deepEqual(executor.calls.map((call) => [...call.argv]), [
    ['sprite-env', 'checkpoints', 'create', '--comment', 'pre-experiment'],
    ['sprite-env', 'checkpoints', 'restore', 'v1'],
  ]);
});

test('parseo tolerante del listado y error ante salida desconocida', () => {
  assert.deepEqual(parseCheckpointList('v0\tinicial\nv1\tlimpio'), [
    { id: 'v0', comment: null, createdAt: null, automatic: false, raw: 'v0\tinicial' },
    { id: 'v1', comment: null, createdAt: null, automatic: false, raw: 'v1\tlimpio' },
  ]);
  assert.deepEqual(parseCheckpointList('no hay checkpoints'), []);
  assert.throws(
    () => parseCheckpointList(''),
    (error: unknown) => error instanceof CheckpointError && error.code === 'unexpected_output',
  );
  assert.throws(
    () => parseCheckpointList('algo raro sin IDs'),
    (error: unknown) => error instanceof CheckpointError && error.code === 'parse',
  );
});

test('fallo de la CLI se propaga como error tipado', async () => {
  const executor = createFakeCommandExecutor(() => ({ stdout: '', stderr: 'permission denied', exitCode: 1 }));
  const control = createCliControl({ executor });
  await assert.rejects(
    () => control.create({ comment: 'x' }),
    (error: unknown) => error instanceof CheckpointError && error.code === 'transport',
  );
});

test('create sin ID en la salida no inventa uno', async () => {
  const executor = createFakeCommandExecutor(() => ({ ...ok, stdout: 'progreso sin versión' }));
  const control = createCliControl({ executor });
  await assert.rejects(
    () => control.create({ comment: 'x' }),
    (error: unknown) => error instanceof CheckpointError && error.code === 'unexpected_output',
  );
});

test('el ejecutor de procesos no usa shell', async () => {
  const executor = createProcessCommandExecutor();
  const result = await executor.run({ argv: [process.execPath, '-p', 'process.version'] });
  assert.equal(result.exitCode, 0);
  assert.match(result.stdout, /^v\d+\./);
});
